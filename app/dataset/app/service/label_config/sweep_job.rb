# frozen_string_literal: true

module LabelConfig
  # The label-config check sweep, queued by every move (and by the one-off
  # check). It processes a dataset's live annotations in id order, in small
  # batches, each batch in its own transaction:
  #
  #   1. Read the dataset's generation. If it differs from the job's, stop: a
  #      newer sweep owns `syncing_stats`.
  #   2. Lock the next batch FOR UPDATE in id order (under `SET LOCAL
  #      lock_timeout`), then lock the batch's entries FOR NO KEY UPDATE in id
  #      order, before any write. The entry lock is what keeps a batch from
  #      holding the dataset row while waiting for an entry a save holds (which
  #      would deadlock with the save).
  #   3. Read the generation again; stop if it changed.
  #   4. Validate each locked annotation against the version's config.
  #   5. Write set-based: one UPDATE for the check columns (and the version bump
  #      for rows whose stamp changes), plus one INSERT ... SELECT into
  #      annotation_changes for those rows.
  #   6. Update the batch's entries' label_config_issue.* keys, refresh the
  #      heartbeat and the job's progress.
  #
  # A deadlock (40P01) retries the batch; a lock timeout raises and the job is
  # retried with backoff like any error. When the last batch is done, clear
  # `syncing_stats` only when the generation still matches.
  class SweepJob < Jobs::Base
    # A raised error (a lock timeout, a deadlock that outlives the batch retry)
    # is retried with backoff; a retried job starts over.
    self.max_retries = 5

    # How many times a single batch is retried on a deadlock before the error
    # propagates and the whole job is retried.
    BATCH_DEADLOCK_RETRIES = 3

    def run_impl
      @dataset_id = arguments.fetch(:dataset_id)
      @version_id = arguments.fetch(:version_id)
      @generation = arguments.fetch(:generation)

      @system = Verse::Auth::Context[:system]
      @datasets = Dataset::Repository.new(@system)
      @annotations = Annotation::Repository.new(@system)
      @entries = Entry::Repository.new(@system)
      @config = load_config(@version_id)

      return unless generation_current?

      @total = live_annotation_count
      @processed = 0
      @issue_counts = Hash.new(0)
      # The batch size adapts to how long a batch takes: it halves after a slow
      # batch and grows back up to `batch_size` after a fast one.
      @current_batch_size = batch_size
      started = Time.now

      cursor = nil
      loop do
        outcome = sweep_batch(cursor)
        break if outcome == :done

        cursor = outcome
      end

      clear_syncing_stats

      Verse.logger.info do
        "[LabelConfig::SweepJob] dataset=#{@dataset_id} version=#{@version_id} " \
          "generation=#{@generation} processed=#{@processed}/#{@total} " \
          "duration=#{(Time.now - started).round(2)}s issues=#{@issue_counts.inspect}"
      end
    end

    private

    # Process one batch in its own transaction. Returns the batch's last id (the
    # next cursor) or `:done` when there is nothing left or the generation
    # changed. A deadlock retries the batch. The batch's duration (from the first
    # lock to commit) drives the next batch's size.
    def sweep_batch(cursor)
      attempts = 0
      begin
        started = Time.now
        result = @annotations.transaction do
          set_lock_timeout

          batch = lock_batch(cursor)
          if batch.empty?
            :done
          else
            @entries.lock_for_sweep(batch.map { |row| row[:entry_id] }.uniq)

            if generation_current?
              changes = batch.filter_map { |row| check_row(row) }
              @annotations.sweep_write(changes)
              update_entry_stats(batch)
              refresh_heartbeat

              @processed += batch.size
              update_progress(@total.zero? ? 1.0 : [@processed.to_f / @total, 1.0].min)

              batch.last[:id]
            else
              :done
            end
          end
        end

        adapt_batch_size(elapsed_ms(started)) if result.is_a?(String)
        result
      rescue Sequel::SerializationFailure => e
        raise unless sqlstate(e) == "40P01"

        attempts += 1
        raise if attempts > BATCH_DEADLOCK_RETRIES

        retry
      end
    end

    # Halve the next batch when this one took longer than `batch_time_ms` from
    # its first lock to commit, otherwise grow it back up to `batch_size`.
    def adapt_batch_size(elapsed_ms)
      @current_batch_size = if elapsed_ms > batch_time_ms
                              [@current_batch_size / 2, 1].max
                            else
                              [@current_batch_size * 2, batch_size].min
                            end
    end

    # Lock the next batch of live annotations in id order, accumulating chunks
    # until `batch_size` rows or `batch_time_ms` elapsed. Each chunk is locked
    # FOR UPDATE, so a row a save holds makes the batch wait (like any writer)
    # until that save commits.
    def lock_batch(cursor)
      rows = []
      started = Time.now
      while rows.size < @current_batch_size
        chunk = @annotations.sweep_batch(
          dataset_id: @dataset_id,
          cursor: cursor,
          limit: [@current_batch_size - rows.size, batch_chunk_size].min
        )
        break if chunk.empty?

        rows.concat(chunk)
        cursor = chunk.last[:id]
        break if elapsed_ms(started) >= batch_time_ms
      end
      rows
    end

    # The check result for one locked row, or nil when nothing changes (stamp,
    # checked version, issues and error flag all unchanged).
    def check_row(row)
      issues = AnnotationValidator.call(
        {
          shape_type: row[:shape_type],
          category: row[:category],
          properties: AnnotationDiff.normalize(row[:properties])
        },
        @config
      )
      has_errors = AnnotationValidator.errors?(issues)
      stamp = has_errors ? row[:label_config_version_id] : @version_id

      issues.each { |issue| @issue_counts[issue[:code].to_s] += 1 }

      unchanged = stamp == row[:label_config_version_id] &&
                  @version_id == row[:label_config_checked_version_id] &&
                  json_value(issues) == json_value(row[:label_config_issues]) &&
                  has_errors == row[:label_config_has_errors]
      return nil if unchanged

      {
        id: row[:id],
        version: row[:version],
        old_stamp: row[:label_config_version_id],
        stamp: stamp,
        checked_version: @version_id,
        issues: issues,
        has_errors: has_errors,
        bump: stamp == row[:label_config_version_id] ? 0 : 1
      }
    end

    def update_entry_stats(batch)
      entry_ids = batch.map { |row| row[:entry_id] }.uniq
      @annotations.client do |db|
        LabelConfig::IssueStats.upsert_many(db, entry_ids)
      end
    end

    def refresh_heartbeat
      @datasets.touch_syncing_stats(@dataset_id)
    end

    def clear_syncing_stats
      @datasets.clear_syncing_stats(@dataset_id, @generation)
    end

    def generation_current?
      @datasets.label_config_generation(@dataset_id) == @generation
    end

    def live_annotation_count
      @annotations.client do |db|
        db[:annotations].where(dataset_id: @dataset_id, deleted_at: nil).count
      end
    end

    def load_config(version_id)
      cached = LabelConfigVersion::SchemaCache.config(version_id)
      return cached if cached

      config = @annotations.client do |db|
        db[:label_config_versions].where(id: version_id).get(:labeling_configuration)
      end
      config = AnnotationDiff.normalize(config) || {}
      LabelConfigVersion::SchemaCache.store(version_id, config)
      config
    end

    def set_lock_timeout
      @annotations.client { |db| db.run("SET LOCAL lock_timeout = #{lock_timeout_ms}") }
    end

    def json_value(value)
      return nil if value.nil?

      JSON.parse(value.to_json)
    end

    def elapsed_ms(started)
      (Time.now - started) * 1000
    end

    def sqlstate(error)
      wrapped = error.respond_to?(:wrapped_exception) ? error.wrapped_exception : error
      result = wrapped.respond_to?(:result) ? wrapped.result : nil
      return nil unless result

      result.error_field(PG::PG_DIAG_SQLSTATE)
    rescue StandardError
      nil
    end

    def sweep_settings
      Verse.config.extra_fields.dig(:idah, :jobs, :label_config_sweep) || {}
    end

    def batch_size
      (sweep_settings[:batch_size] || 200).to_i
    end

    def batch_time_ms
      (sweep_settings[:batch_time_ms] || 200).to_i
    end

    def batch_chunk_size
      (sweep_settings[:batch_chunk_size] || 25).to_i
    end

    def lock_timeout_ms
      (sweep_settings[:lock_timeout_ms] || 3000).to_i
    end
  end
end

# frozen_string_literal: true

module LabelConfig
  # The `label_config_issue.*` entry-stat keys, computed from an entry's live
  # annotations' stored check columns. Every writer (annotation saves, the sweep
  # job, the full `EntryStats::Recompute`) produces the same keys from the same
  # inputs, so they agree:
  #
  #   label_config_issue.count            number of live annotations with errors
  #                                       (the "flagged" count)
  #   label_config_issue.<code>.count     number of issues with that code, across
  #                                       live annotations (warnings included)
  #   label_config_issue.unchecked.count  number of live annotations not checked
  #                                       against the dataset's current version
  #   orphan_category.count               alias of the unknown_category count, so
  #                                       the orphan_categories filter stays right
  #                                       until cleanup removes it
  #
  # Soft-deleted annotations and system shapes (declared via the plugin manifest's
  # `systemShapes`, e.g. the image plugin's "done-area") are excluded everywhere:
  # a system shape is not an annotator-drawn annotation, so it never counts as
  # unchecked.
  module IssueStats
    # The issue codes the validator can produce.
    CODES = AnnotationValidator::SEVERITIES.keys.map(&:to_s).freeze

    class << self
      # Stats from annotation records or rows (the full recompute, which has the
      # annotations loaded). `current_version_id` is the dataset's current
      # version.
      def from_annotations(annotations, current_version_id)
        system_shapes = PluginSystem::SystemShapes.for_all
        live = annotations.reject do |annotation|
          fetch(annotation, :deleted_at) || system_shapes.include?(fetch(annotation, :shape_type))
        end
        build(live, current_version_id) { |annotation| fetch(annotation, :label_config_issues) }
      end

      # Stats read from the database for one entry (annotation saves, the sweep).
      # Computed in one statement, so the annotation rows and their issues are
      # never loaded into Ruby.
      def for_entry(db, entry_id)
        shapes = system_shapes
        row = db.fetch(entry_stats_sql(shapes), entry_id, *shapes).first
        stats_from_row(row)
      end

      # Upsert the issue keys for one entry, leaving every other stat key alone.
      def upsert(db, entry_id)
        stats = for_entry(db, entry_id)
        now = Time.now
        rows = stats.map do |key, value|
          {
            id: UUIDv7.generate,
            entry_id: entry_id,
            key: key.to_s,
            value: value.to_s,
            created_at: now,
            updated_at: now
          }
        end
        return if rows.empty?

        db[:entry_stats]
          .insert_conflict(
            target: %i[entry_id key],
            update: { value: Sequel[:excluded][:value], updated_at: Sequel[:excluded][:updated_at] }
          )
          .multi_insert(rows)
      end

      # Upsert the issue keys for several entries in one statement (the sweep
      # refreshes a whole batch's entries at once). Every key is written for
      # every entry, zeros included, exactly like `upsert`.
      def upsert_many(db, entry_ids)
        entry_ids = Array(entry_ids).uniq
        return if entry_ids.empty?

        shapes = system_shapes
        rows = db.fetch(batch_stats_sql(shapes, entry_ids.size), *entry_ids, *shapes).all
        return if rows.empty?

        now = Time.now
        records = rows.map do |row|
          {
            id: UUIDv7.generate,
            entry_id: row[:entry_id],
            key: row[:key],
            value: row[:value],
            created_at: now,
            updated_at: now
          }
        end

        db[:entry_stats]
          .insert_conflict(
            target: %i[entry_id key],
            update: { value: Sequel[:excluded][:value], updated_at: Sequel[:excluded][:updated_at] }
          )
          .multi_insert(records)
      end

      private

      def system_shapes
        PluginSystem::SystemShapes.for_all.to_a
      end

      # One statement returning the error count, the unchecked count and the
      # per-code counts (as a JSON object) for an entry's live, non-system
      # annotations. `?` placeholders: the entry id, then the system shapes.
      def entry_stats_sql(shapes)
        shape_filter = if shapes.empty?
                         ""
                       else
                         "AND (a.shape_type IS NULL OR a.shape_type NOT IN (#{Array.new(shapes.size, "?").join(", ")}))"
                       end

        <<~SQL
          WITH live AS (
            SELECT a.label_config_has_errors AS has_errors,
                   a.label_config_checked_version_id AS checked,
                   a.label_config_issues AS issues,
                   d.label_config_version_id AS current_version
            FROM annotations a
            JOIN entries e ON e.id = a.entry_id
            JOIN datasets d ON d.id = e.dataset_id
            WHERE a.entry_id = ? AND a.deleted_at IS NULL
              #{shape_filter}
          ),
          codes AS (
            SELECT issue->>'code' AS code, COUNT(*) AS count
            FROM live,
                 jsonb_array_elements(
                   CASE WHEN jsonb_typeof(live.issues) = 'array' THEN live.issues ELSE '[]'::jsonb END
                 ) AS issue
            GROUP BY 1
          )
          SELECT
            (SELECT COUNT(*) FROM live WHERE has_errors) AS error_count,
            (SELECT COUNT(*) FROM live WHERE checked IS DISTINCT FROM current_version OR has_errors IS NULL)
              AS unchecked_count,
            COALESCE((SELECT jsonb_object_agg(code, count) FROM codes), '{}'::jsonb) AS code_counts
        SQL
      end

      # One statement returning `(entry_id, key, value)` rows for several entries
      # at once. `?` placeholders: the entry ids, then the system shapes.
      def batch_stats_sql(shapes, entry_count)
        shape_filter = if shapes.empty?
                         ""
                       else
                         "AND (a.shape_type IS NULL OR a.shape_type NOT IN (#{Array.new(shapes.size, "?").join(", ")}))"
                       end
        entry_placeholders = Array.new(entry_count, "?").join(", ")
        code_values = CODES.map { |code| "('#{code}')" }.join(", ")

        <<~SQL
          WITH live AS (
            SELECT a.entry_id AS entry_id,
                   a.label_config_has_errors AS has_errors,
                   a.label_config_checked_version_id AS checked,
                   a.label_config_issues AS issues,
                   d.label_config_version_id AS current_version
            FROM annotations a
            JOIN entries e ON e.id = a.entry_id
            JOIN datasets d ON d.id = e.dataset_id
            WHERE a.entry_id IN (#{entry_placeholders}) AND a.deleted_at IS NULL
              #{shape_filter}
          ),
          per_entry AS (
            SELECT entry_id,
                   COUNT(*) FILTER (WHERE has_errors) AS error_count,
                   COUNT(*) FILTER (WHERE checked IS DISTINCT FROM current_version OR has_errors IS NULL)
                     AS unchecked_count
            FROM live
            GROUP BY entry_id
          ),
          codes AS (
            SELECT live.entry_id AS entry_id, issue->>'code' AS code, COUNT(*) AS count
            FROM live,
                 jsonb_array_elements(
                   CASE WHEN jsonb_typeof(live.issues) = 'array' THEN live.issues ELSE '[]'::jsonb END
                 ) AS issue
            GROUP BY 1, 2
          ),
          code_agg AS (
            SELECT entry_id, jsonb_object_agg(code, count) AS code_counts
            FROM codes
            GROUP BY entry_id
          ),
          stats AS (
            SELECT p.entry_id, p.error_count, p.unchecked_count, COALESCE(c.code_counts, '{}'::jsonb) AS code_counts
            FROM per_entry p
            LEFT JOIN code_agg c ON c.entry_id = p.entry_id
          ),
          code_list(code) AS (
            VALUES #{code_values}
          )
          SELECT entry_id, key, value FROM (
            SELECT entry_id, 'label_config_issue.count' AS key, error_count::text AS value FROM stats
            UNION ALL
            SELECT entry_id, 'label_config_issue.unchecked.count', unchecked_count::text FROM stats
            UNION ALL
            SELECT s.entry_id, 'label_config_issue.' || cl.code || '.count', COALESCE(s.code_counts->>cl.code, '0')
            FROM stats s CROSS JOIN code_list cl
            UNION ALL
            SELECT entry_id, 'orphan_category.count', COALESCE(code_counts->>'unknown_category', '0') FROM stats
          ) AS rows
        SQL
      end

      def stats_from_row(row)
        code_counts = row[:code_counts] || {}
        stats = {
          "label_config_issue.count" => row[:error_count].to_i.to_s,
          "label_config_issue.unchecked.count" => row[:unchecked_count].to_i.to_s
        }
        CODES.each { |code| stats["label_config_issue.#{code}.count"] = (code_counts[code] || 0).to_i.to_s }
        stats["orphan_category.count"] = (code_counts["unknown_category"] || 0).to_i.to_s
        stats
      end

      def build(live, current_version_id)
        error_count = 0
        unchecked_count = 0
        per_code = Hash.new(0)

        live.each do |annotation|
          error_count += 1 if fetch(annotation, :label_config_has_errors) == true

          checked = fetch(annotation, :label_config_checked_version_id)
          unchecked_count += 1 if checked.nil? || checked != current_version_id

          issues = yield(annotation)
          next unless issues.respond_to?(:each) && !issues.is_a?(String)

          issues.each do |issue|
            code = issue_code(issue)
            per_code[code] += 1 if code
          end
        end

        stats = {
          "label_config_issue.count" => error_count.to_s,
          "label_config_issue.unchecked.count" => unchecked_count.to_s
        }
        CODES.each { |code| stats["label_config_issue.#{code}.count"] = per_code[code].to_s }
        stats["orphan_category.count"] = per_code["unknown_category"].to_s
        stats
      end

      def issue_code(issue)
        return nil unless issue.respond_to?(:[])

        code = issue[:code] || issue["code"]
        code&.to_s
      end

      # A Record answers to the field name; a Sequel row is a Hash with symbol
      # keys. `label_config_issues` on a row is a JSONB wrapper, which still
      # responds to `each` and `[]`.
      def fetch(annotation, key)
        if annotation.is_a?(Hash)
          annotation[key] || annotation[key.to_s]
        else
          annotation.public_send(key)
        end
      end
    end
  end
end

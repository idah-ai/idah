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
  # Soft-deleted annotations are excluded everywhere.
  module IssueStats
    # The issue codes the validator can produce.
    CODES = AnnotationValidator::SEVERITIES.keys.map(&:to_s).freeze

    class << self
      # Stats from annotation records or rows (the full recompute, which has the
      # annotations loaded). `current_version_id` is the dataset's current
      # version.
      def from_annotations(annotations, current_version_id)
        live = annotations.reject { |annotation| fetch(annotation, :deleted_at) }
        build(live, current_version_id) { |annotation| fetch(annotation, :label_config_issues) }
      end

      # Stats read from the database for one entry (annotation saves, the sweep).
      def for_entry(db, entry_id)
        rows = db[:annotations]
               .where(entry_id: entry_id, deleted_at: nil)
               .select(:label_config_issues, :label_config_has_errors, :label_config_checked_version_id)
               .all
        current_version_id = db[:entries]
                             .join(:datasets, id: Sequel[:entries][:dataset_id])
                             .where(Sequel[:entries][:id] => entry_id)
                             .get(Sequel[:datasets][:label_config_version_id])
        build(rows, current_version_id) { |row| row[:label_config_issues] }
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

      private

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

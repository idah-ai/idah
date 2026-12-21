# frozen_string_literal: true

require "time"

module Log
  class Record < Verse::Model::Record::Base
    type Resource::Audit::Logs

    field :id, type: Integer, primary: true

    field :actor_account_id, type: Integer, readonly: true
    field :actor_account_email, type: [String, NilClass], readonly: true
    field :actor_account_role_name, type: [String, NilClass], readonly: true

    field :action, type: String, readonly: true

    field :resource_service, type: String, readonly: true
    field :resource_type, type: String, readonly: true
    field :resource_id, type: String, readonly: true

    field :organization_id, type: [Integer, NilClass], readonly: true
    field :project_id, type: [String, NilClass], readonly: true
    field :dataset_id, type: [String, NilClass], readonly: true
    field :entry_id, type: [String, NilClass], readonly: true

    field :event_timestamp, type: Time, readonly: true

    field :metadata, type: Hash, readonly: true

    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true
  end

  class Repository < Verse::Sequel::Repository
    self.table = "logs"
    self.resource = "audit:logs"

    encoder :metadata, Verse::Sequel::JsonEncoder

    custom_filter :actor_account_role_name__nin do |collection, value|
      collection.where(Sequel.lit("actor_account_role_name NOT IN ?  OR actor_account_role_name IS NULL", value))
    end

    # Combined filter for project_id IN (...) OR project_id IS NULL. Used by the
    # service when a caller combines `project_id` with `project_id__exists=false`.
    custom_filter :__project_id_or_null__ do |collection, value|
      collection.where(
        Sequel.|({ project_id: value }, { project_id: nil })
      )
    end

    # Filter by event (resource_type + action combination).
    # Returns logs matching any of the given (resource_type, action) pairs.
    custom_filter :event__in do |collection, value|
      pairs = Array(value)
      next collection if pairs.empty?

      conditions = pairs.map do |pair|
        resource_type, action = pair.split(":", 2)
        Sequel.&({ resource_type: resource_type, action: action })
      end
      collection.where(Sequel.|(*conditions))
    end

    WINDOW_SECONDS = 300 # 5 minutes

    def upsert_annotation_update(attributes)
      window_start = round_to_5_minutes(attributes[:event_timestamp])
      window_end = window_start + WINDOW_SECONDS

      transaction do
        existing = table.where(
          actor_account_id: attributes[:actor_account_id],
          resource_id: attributes[:resource_id],
          action: "updated",
          resource_type: "annotations"
        ) { (event_timestamp >= window_start) & (event_timestamp < window_end) }
                        .order(Sequel.desc(:id)).for_update.first

        if existing
          # Check if there was a delete/restore since this row was last updated.
          # Compares `id` (insertion order into this table)
          disrupted = table.where(
            resource_type: "annotations",
            resource_id: attributes[:resource_id],
            action: %w[deleted restored]
          ) { id > existing[:id] }.any?

          if disrupted
            id = create(fresh_annotation_update_attributes(attributes))
            find!(id)
          else
            # Single statement: bump update_count, stamp last_event_at. The
            # row's `event_timestamp` column is left untouched — it stays the
            # first update's real time, which is what sort/range filters key on.
            table.where(id: existing[:id]).update(
              metadata: Sequel.lit(
                "metadata || jsonb_build_object(" \
                "'update_count', COALESCE((metadata->>'update_count')::int, 0) + 1, " \
                "'last_event_at', ?::text)",
                attributes[:event_timestamp].utc.iso8601
              )
            )
            find!(existing[:id])
          end
        else
          id = create(fresh_annotation_update_attributes(attributes))
          find!(id)
        end
      end
    end

    private

    # First row of a new aggregation window: store the real event time (not
    # the rounded window start) so later updates in the same window keep
    # sorting/filtering against this row's true time.
    def fresh_annotation_update_attributes(attributes)
      attributes.merge(
        metadata: {
          update_count: 1,
          last_event_at: attributes[:event_timestamp].utc.iso8601
        }
      )
    end

    def round_to_5_minutes(time)
      t = time.utc
      Time.utc(t.year, t.month, t.day, t.hour, (t.min / 5) * 5, 0)
    end
  end
end

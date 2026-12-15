# frozen_string_literal: true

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

    field :update_count, type: [Integer, NilClass], readonly: true

    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true
  end

  class Repository < Verse::Sequel::Repository
    self.table = "logs"
    self.resource = "audit:logs"

    custom_filter :actor_account_role_name__nin do |collection, value|
      collection.where(Sequel.lit("actor_account_role_name NOT IN ?  OR actor_account_role_name IS NULL", value))
    end

    # Filter by annotation ID: the existing `resource_id` stores the annotation
    # UUID, so this is just `resource_id` + `resource_type = "annotations"`.
    custom_filter :annotation_id__eq do |collection, value|
      collection.where(resource_id: value, resource_type: "annotations")
    end

    custom_filter :project_id__null do |collection, value|
      no_project_related = value.to_s.downcase == "true"
      if no_project_related
        collection.where(project_id: nil)
      else
        collection.where(Sequel.~(project_id: nil))
      end
    end

    # Combined filter for project_id__null=true + project_id__in/eq.
    custom_filter :__project_id_or_null__ do |collection, value|
      collection.where(
        Sequel.|({ project_id: value }, { project_id: nil })
      )
    end

    # Filter by event (resource_type + action combination).
    # Value is an array of "resource_type:action" strings.
    # Returns logs matching any of the given (resource_type, action) pairs.
    custom_filter :event__in do |collection, value|
      conditions = value.map do |pair|
        resource_type, action = pair.split(":", 2)
        Sequel.&({ resource_type: resource_type, action: action })
      end
      collection.where(Sequel.|(*conditions))
    end

    # Upsert for annotation update aggregation.
    # Finds an existing row for the same actor + annotation + 5-minute window
    # and increments update_count. If none exists, inserts a new row.
    # If a `deleted` or `restored` event occurred for this annotation after
    # the existing row was created, starts a fresh row instead — updates
    # after a delete+restore cycle should not aggregate with pre-delete ones.
    def upsert_annotation_update(attributes)
      window_start = round_to_5_minutes(attributes[:event_timestamp])

      transaction do
        existing = table.where(
          actor_account_id: attributes[:actor_account_id],
          resource_id: attributes[:resource_id],
          event_timestamp: window_start,
          action: "updated",
          resource_type: "annotations"
        ).order(Sequel.desc(:id)).for_update.first

        if existing
          # Check if there was a delete/restore since this row was last updated.
          # Uses `updated_at` (auto-bumped by DB trigger on every write) instead
          # of `created_at` to avoid clock-mismatch when the consumer is behind.
          disrupted = table.where(
            resource_id: attributes[:resource_id],
            action: %w[deleted restored]
          ) { event_timestamp > existing[:updated_at] }.any?

          if disrupted
            id = create(attributes.merge(event_timestamp: window_start, update_count: 1))
            find!(id)
          else
            table.where(id: existing[:id])
                 .update(update_count: Sequel[:update_count] + 1)
            find!(existing[:id])
          end
        else
          id = create(attributes.merge(event_timestamp: window_start, update_count: 1))
          find!(id)
        end
      end
    end

    private

    def round_to_5_minutes(time)
      t = time.utc
      Time.utc(t.year, t.month, t.day, t.hour, (t.min / 5) * 5, 0)
    end
  end
end

# frozen_string_literal: true

module Annotation
  class Service < Verse::Service::Base
    use annotations: Annotation::Repository,
        entries: Entry::Repository,
        entry_work_times: EntryWorkTime::Repository
    use_system system_entry_time_slots: EntryTimeSlot::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      result = annotations.index(
        filter,
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )

      merge_annotation_shapes(result)

      result
    end

    def show(id, included: [])
      record = annotations.find!(id, included: included)

      merge_annotation_shapes([record])

      record
    end

    def create(record)
      # Validate required relationships
      unless record.entry
        raise Verse::Error::ValidationFailed,
              "entry relationship is required to create an annotation"
      end

      # Validate required category — mirror the entry-relationship check above.
      # Do not rely on the plugin UI's gating alone; this is exactly the gap
      # that let historical null rows exist in the first place.
      if record.category.nil? || record.category.to_s.strip.empty?
        raise Verse::Error::ValidationFailed,
              "category is required to create an annotation"
      end

      # Organization Owner can find the entry in their scope
      # Project Owner can find the entry in their projects
      # Annotator and Reviewer can find the entry only if assigned to them
      entry = entries.find(record.entry.id)

      unless entry
        raise Verse::Error::ValidationFailed,
              "entry not found to create an annotation"
      end

      # Prevent modifications on completed entries
      check_entry_not_completed!(entry, :create)

      # Creating an annotation requires effective rank >= project_owner on the
      # project, or an annotator/reviewer membership on the entry's project.
      ensure_annotation_create_access!(entry.project_id)

      # Assign attributes
      attributes = record.attributes
      attributes[:id] = record.id || UUIDv7.generate
      attributes[:project_id] = entry.project_id
      attributes[:dataset_id] = entry.dataset_id
      attributes[:entry_id] = entry.id
      attributes[:created_by_email] = auth_context.metadata[:email]

      begin
        annotations.transaction do
          id = annotations.create(attributes)
          record = annotations.find!(id)
          touch_time_tracking(entry)
          mark_dataset_version(record)
          record
        end
      # Rescue Verse::Error::CannotCreateRecord to catch a retry create from a
      # slow client that may have hung up on the previous response.
      # PS: it only solve for create with no further updates in the same rpc batch
      rescue Verse::Error::CannotCreateRecord => e
        annotation = annotations.find(attributes[:id])
        raise e unless annotation

        annotation_h = annotation.to_h
        sliced_annotation = annotation_h.except(*(annotation_h.keys - attributes.keys))
        raise e unless sliced_annotation == attributes

        mark_dataset_version(annotation)
        annotation
      end
    end

    def update(record)
      annotations.transaction do
        annotation = annotations.find!(record.id, included: [:entry])

        check_entry_not_completed!(annotation.entry, :update)

        annotations.update!(record.id, record.attributes)
        touch_time_tracking(annotation.entry)
        mark_dataset_version(annotations.find!(record.id))
      end
    end

    def update_attr(id, attributes)
      annotations.transaction do
        annotation = annotations.find!(id, included: [:entry])

        check_entry_not_completed!(annotation.entry, :update)

        annotations.update!(id, attributes)
        touch_time_tracking(annotation.entry)
        mark_dataset_version(annotations.find!(id))
      end
    end

    def delete(id)
      annotations.transaction do
        annotation = annotations.find!(id, included: [:entry])

        check_entry_not_completed!(annotation.entry, :delete)

        annotations.soft_delete(id, deleted_by_email: auth_context.metadata[:email])
        touch_time_tracking(annotation.entry)
        annotations.find!(id) # return the tombstoned record, not nil
      end
    end

    def restore(id)
      annotations.transaction do
        annotation = annotations.find!(id, included: [:entry])
        check_entry_not_completed!(annotation.entry, :update)
        annotations.restore(id)
        touch_time_tracking(annotation.entry)
        record = annotations.find!(id)
        merge_annotation_shapes([record])
        record
      end
    end

    # ─── Shape child-record operations ───────────────────────────────────

    #
    # Write (upsert) or delete several annotation_shape rows as one write.
    # entries is [{ key: String, value: Hash | nil }]. The RPC schema validates
    # each entry's shape; this method validates what the schema cannot express:
    # non-empty, unique non-empty keys, at most WRITE_SHAPES_MAX_ENTRIES, and a
    # missing value meaning nil (delete). The repository owns the SQL; the
    # service keeps the permission and entry-completion guards, enforced
    # uniformly regardless of direction (write or delete).
    #
    WRITE_SHAPES_MAX_ENTRIES = 1000

    def write_shapes(annotation_id, entries)
      entries = entries.to_a

      raise Verse::Error::ValidationFailed, "entries must not be empty" if entries.empty?

      if entries.size > WRITE_SHAPES_MAX_ENTRIES
        raise Verse::Error::ValidationFailed,
              "too many entries (max #{WRITE_SHAPES_MAX_ENTRIES})"
      end

      normalized = entries.map do |entry|
        key = entry[:key]
        value = entry[:value]

        if key.nil? || key.to_s.strip.empty?
          raise Verse::Error::ValidationFailed, "key is required"
        end

        unless value.nil? || value.is_a?(Hash)
          raise Verse::Error::ValidationFailed,
                "value must be null (to delete) or a Hash (to upsert)"
        end

        { key: key.to_s, value: }
      end

      keys = normalized.map { |e| e[:key] }
      if keys.uniq.size != keys.size
        raise Verse::Error::ValidationFailed, "keys must be unique"
      end

      annotations.transaction do
        annotation = annotations.find!(annotation_id, included: [:entry])

        check_entry_not_completed!(annotation.entry, :update)

        # Guard against writing shape tiles to a soft-deleted annotation — a
        # stale client could otherwise resurrect data on a tombstoned annotation
        # via the tile-sync path.
        if annotation.deleted_at
          raise Verse::Error::ValidationFailed,
                "Cannot write shape to a deleted annotation"
        end

        annotations.write_shapes(annotation_id, normalized)
      end
    end

    def write_shape(annotation_id, key, value)
      write_shapes(annotation_id, [{ key:, value: }])
    end

    private

    # Carry the dataset's current version on write responses (create/update),
    # so the tool can show a reload notice when its loaded version is outdated.
    # The repository wrote the check against that version, so the annotation's
    # checked version is it.
    def mark_dataset_version(record)
      record.dataset_label_config_version_id = record.label_config_checked_version_id
      record
    end

    # Fire-and-forget time tracking: records the current user's activity on the
    # entry. Never raises (safe_touch uses a savepoint + rescues).
    def touch_time_tracking(entry)
      TimeTracking.safe_touch(
        entry_repo: entries,
        slot_repo: system_entry_time_slots,
        work_repo: entry_work_times,
        entry_id: entry.id,
        account_id: auth_context.metadata[:id],
        email: auth_context.metadata[:email]
      )
    end

    def merge_annotation_shapes(records)
      annotation_ids = records.map(&:id)
      return if annotation_ids.empty?

      rows = nil
      annotations.client do |db|
        rows = db[:annotation_shape]
               .where(annotation_id: annotation_ids)
               .all
      end

      return if rows.empty?

      grouped = rows.group_by { |r| r[:annotation_id] }

      records.each do |record|
        shapes = grouped[record.id]
        next unless shapes

        shapes.each do |shape|
          # Convert DB row to plain Ruby types:
          # - key is a symbol from Sequel, convert to string
          # - value is a Sequel::Postgres::JSONBHash (Delegator wrapping Hash),
          #   convert to plain Hash via .to_h (which unwraps Delegator)
          key = shape[:key].to_s
          val = shape[:value].respond_to?(:to_h) ? shape[:value].to_h : shape[:value]

          record.shape_args[key] = val
        end
      end
    end

    def check_entry_not_completed!(entry, operation)
      return unless entry&.status == "completed"

      raise Verse::Error::ValidationFailed,
            "Cannot #{operation} annotations on a completed entry"
    end

    # Creating an annotation requires effective rank >= project_owner, or an
    # annotator/reviewer membership on the entry's project. Decides on the
    # resolver so an org_owner with a membership on a foreign project is
    # evaluated with their membership role.
    def ensure_annotation_create_access!(project_id)
      access = ProjectAccess::Service.resolve(
        auth_context, project_id, action: :create, resource: annotations.class.resource
      )
      return if %i[all org_owner].include?(access)

      return if %i[project_owner annotator reviewer].include?(access)

      raise Verse::Error::Unauthorized,
            "You do not have permission to create annotation on this project"
    end
  end
end

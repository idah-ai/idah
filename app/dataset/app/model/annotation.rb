# frozen_string_literal: true

module Annotation
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Annotations

    field :id, type: String, primary: true
    field :project_id, type: String, readonly: true
    field :dataset_id, type: String, readonly: true
    field :entry_id, type: String, readonly: true

    field :shape_type, type: String
    field :shape_args, type: Hash
    field :category, type: String
    field :properties, type: Hash
    field :metadata, type: Hash

    # Soft-delete fields. Read-only over the API: only `soft_delete`, `restore`
    # and `create` (when duplicating a soft-deleted annotation) set them; they
    # are still returned by the API.
    field :deleted_at, type: Time, readonly: true
    field :deleted_by_email, type: String, readonly: true

    field :version, type: Integer, readonly: true

    # Label configuration check. `label_config_version_id` is the version the
    # annotation last passed (a re-stamp is an ordinary tracked history change).
    # The other three are the check result and are not tracked. All four are
    # read-only: the repository writes them, never a client.
    field :label_config_version_id, type: [String, NilClass], readonly: true
    field :label_config_checked_version_id, type: [String, NilClass], readonly: true
    field :label_config_issues, type: [Array, NilClass], readonly: true
    field :label_config_has_errors, type: [TrueClass, FalseClass, NilClass], readonly: true

    # The dataset's current version, carried by write responses so the tool can
    # tell when its loaded version is outdated (null elsewhere). Not a column:
    # the service sets it on write responses only.
    field :dataset_label_config_version_id, type: [String, NilClass], readonly: true

    # `@fields` is frozen, so swap in a merged copy rather than mutating it.
    def dataset_label_config_version_id=(value)
      @fields = @fields.merge(dataset_label_config_version_id: value)
    end

    field :created_by_email, type: String, readonly: true
    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true

    belongs_to :project, repository: "Project::Repository", foreign_key: :project_id
    belongs_to :dataset, repository: "Dataset::Repository", foreign_key: :dataset_id
    belongs_to :entry, repository: "Entry::Repository", foreign_key: :entry_id
  end

  class Repository < Verse::Sequel::Repository
    include ActorEventMetadata

    self.table = "annotations"
    self.resource = Resource::Dataset::Annotations

    encoder :shape_args, Verse::Sequel::JsonEncoder
    encoder :properties, Verse::Sequel::JsonEncoder
    encoder :metadata, Verse::Sequel::JsonEncoder
    encoder :label_config_issues, Verse::Sequel::JsonEncoder

    # Soft-delete visibility filter. Deleted annotations are returned by default
    # (matching how `disabled_at` works on project_members — no default exclusion).
    # Consumers opt into filtering via `deleted: "true"/"false"`.
    custom_filter :deleted do |collection, value|
      enabled = value.to_s.downcase == "true"
      if enabled
        collection.where(Sequel.~(deleted_at: nil))
      else
        collection.where(deleted_at: nil)
      end
    end

    # The dataset's current version, as a correlated subquery over the
    # annotation's dataset. A live annotation is valid when it was checked
    # against that version and has no errors, invalid when it was checked
    # against it and has errors, and unchecked otherwise (checked against
    # another version, or never checked).
    CURRENT_VERSION_SQL = "(SELECT d.label_config_version_id FROM datasets d WHERE d.id = annotations.dataset_id)"

    # The three status filters are declared separately because Verse matches a
    # custom filter by its whole key (`label_config_status__in` would otherwise
    # fall through to the generic `in` operator on a non-existent column).
    custom_filter :label_config_status do |collection, value|
      collection.where(label_config_status_condition(value))
    end

    custom_filter :label_config_status__in do |collection, value|
      conditions = Array(value).map { |status| label_config_status_condition(status) }
      next collection.where(Sequel.lit("false")) if conditions.empty?

      collection.where(Sequel.|(*conditions))
    end

    custom_filter :label_config_status__neq do |collection, value|
      collection.where(Sequel.~(label_config_status_condition(value)))
    end

    def label_config_status_condition(status)
      current = CURRENT_VERSION_SQL
      case status.to_s
      when "valid"
        Sequel.lit(
          "annotations.label_config_checked_version_id = #{current} " \
          "AND annotations.label_config_has_errors = false"
        )
      when "invalid"
        Sequel.lit(
          "annotations.label_config_checked_version_id = #{current} " \
          "AND annotations.label_config_has_errors = true"
        )
      when "unchecked"
        Sequel.lit(
          "(annotations.label_config_checked_version_id IS DISTINCT FROM #{current} " \
          "OR annotations.label_config_has_errors IS NULL)"
        )
      else
        raise Verse::Error::ValidationFailed, "unknown label_config_status: #{status}"
      end
    end

    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }

        scope.as_org_owner? do
          if auth_context.custom_scopes[:project]
            # API-key project scope: no membership union.
            table.where(project_id: auth_context.custom_scopes[:project])
          else
            table.where(org_projects_condition | user_project_scoped_condition(action))
          end
        end

        scope.as_user? { table.where(user_project_scoped_condition(action)) }
      end
    end

    # New annotations always start at version 1, whatever `attributes` carries
    # (duplication in `Entry::Service#duplicate_entries` copies `annotation.fields`,
    # which includes the source's `version`). Records a `created` history row
    # with one `+` entry per tracked field that is not nil, inside the same
    # transaction as the insert.
    #
    # The label configuration check runs here too: the merged state is validated
    # against the dataset's current version and the check columns are overwritten,
    # so a `duplicate_entries` copy never inherits the source's result. A copy of
    # a soft-deleted annotation (`deleted_at` set) gets all four columns null.
    #
    # `update_stats: false` (in the optional positional options hash, so callers
    # that pass a bare attribute hash keep working) skips the entry's issue-stats
    # refresh, so a caller copying many annotations into one entry
    # (duplicate_entries) can refresh it once, after its last copy, instead of
    # once per copy.
    def create(attributes, options = {})
      update_stats = options.fetch(:update_stats, true)
      with_db_mode(:rw) do
        transaction do
          attributes = drop_non_column_attributes(attributes.dup)
          attributes[:version] = 1

          checked = nil
          if attributes[:deleted_at]
            attributes = attributes.merge(null_check_columns)
          else
            checked = check_columns_for(attributes, dataset_current_version(attributes[:dataset_id]), nil)
            attributes = attributes.merge(checked)
          end

          id = nil
          with_metadata do
            add_metadata(
              project_id: attributes[:project_id],
              dataset_id: attributes[:dataset_id],
              entry_id: attributes[:entry_id]
            )
            id = super(attributes)
          end

          # The insert fired the cascade trigger, which holds the dataset row
          # until commit, so the version read now is final. If it moved since the
          # check, re-validate and rewrite the check columns in the same
          # transaction.
          if checked
            final = recheck_columns(attributes, attributes[:dataset_id], nil, checked)
            if final
              write_check_columns(id, final)
              attributes = attributes.merge(final)
            end
          end

          # A new annotation always changes the entry's issue stats (it is a new
          # live row, or a copy of a soft-deleted one). Written inside this
          # transaction, so a concurrent full recompute can't overwrite it.
          update_issue_stats(attributes[:entry_id]) if update_stats

          record_create_change!(id, attributes)
          id
        end
      end
    end

    # Refresh an entry's issue stats once, outside a `create`. Used by
    # `duplicate_entries` after it has copied every annotation of an entry.
    def refresh_issue_stats(entry_id)
      with_db_mode(:rw) { update_issue_stats(entry_id) }
    end

    # Read-only fields an op may still write. Only soft_delete and restore pass
    # these ops.
    OP_WRITABLE_FIELDS = {
      deleted: %i[deleted_at deleted_by_email],
      restored: %i[deleted_at deleted_by_email],
    }.freeze

    # The four label configuration check columns, all written by the repository.
    # `label_config_version_id` is tracked history; the other three are not.
    CHECK_COLUMNS = %i[
      label_config_version_id
      label_config_checked_version_id
      label_config_issues
      label_config_has_errors
    ].freeze

    # Attributes that are not columns of `annotations` (computed fields).
    # `create` accepts read-only fields, so it must drop these before the insert;
    # `update` drops them through the read-only filter.
    NON_COLUMN_ATTRIBUTES = %i[dataset_label_config_version_id].freeze

    # Update an annotation: enforces the fields this op may write, rejects a
    # blank category, and keeps `annotation_shape` keys out of the `shape_args`
    # column — the rules JSON:API and RPC update share, because they live below
    # both entry points. Records one `updated` history row with the exact diff
    # at `version + 1`; a write that changes nothing writes nothing and does
    # not bump the version.
    #
    # The label configuration check runs here (unless `op` is a soft delete): the
    # stored row merged with the incoming change is validated against the
    # dataset's current version, and the check columns are written even when the
    # tracked diff is empty. `label_config_version_id` is a tracked field, so a
    # save whose only change is a new stamp bumps the version and records a
    # history row; a write that changes only the other three check columns
    # records no history and does not bump the version.
    #
    # `op` selects which read-only fields the write may still touch (the
    # soft_delete / restore ops) and names the history row; it is not passed
    # to `super`. `scope` keeps its base-method default (`scoped(:update)`) so
    # callers such as `update!` pass one.
    def update(id, attributes, scope: scoped(:update), op: :updated) # rubocop:disable Naming/MethodParameterName
      with_db_mode(:rw) do
        transaction do
          allowed = OP_WRITABLE_FIELDS.fetch(op, [])
          attributes = attributes.reject do |key, _|
            field = Annotation::Record.fields[key.to_sym]
            key.to_sym == :id || field.nil? || (field[:readonly] && !allowed.include?(key.to_sym))
          end
          attributes = drop_non_column_attributes(attributes)

          if attributes.key?(:category) &&
             (attributes[:category].nil? || attributes[:category].to_s.strip.empty?)
            raise Verse::Error::ValidationFailed,
                  "category is required to update an annotation"
          end

          row = scope.where(id:).for_update.first
          return false unless row

          shape_keys = attributes.key?(:shape_args) ? shape_store_keys(id) : []
          strip_shape_store_keys(attributes, shape_keys)

          changes = diff_for_update(row, attributes, shape_keys)

          # The check columns are written by the repository after the read-only
          # filter, so a client can never set them.
          checked = nil
          state = row.merge(attributes)
          unless op == :deleted
            checked = check_columns_for(state, dataset_current_version(row[:dataset_id]), row[:label_config_version_id])
          end

          has_tracked = changes.any? || stamp_changed?(row, checked)
          return true if !has_tracked && (checked.nil? || !check_columns_changed?(row, checked))

          # Whether this write changes the entry's issue stats: the check columns
          # changed, or the annotation was soft-deleted / restored. A write that
          # only touches a tracked field the check doesn't read (shape_args) does
          # not.
          stats_changed = attributes.key?(:deleted_at) || (checked && check_columns_changed?(row, checked))

          write_attrs = attributes.dup
          write_attrs.merge!(checked) if checked
          version = row[:version]
          if has_tracked
            version = row[:version] + 1
            write_attrs[:version] = version
          end

          # Attach the entry/dataset context to the `updated` event so the
          # entry-stats listener (which recomputes on annotation changes) can
          # resolve the entry.
          success = with_metadata do
            add_metadata(
              project_id: row[:project_id],
              dataset_id: row[:dataset_id],
              entry_id: row[:entry_id],
              old_category: row[:category],
              shape_type: row[:shape_type]
            )
            super(id, write_attrs, scope:)
          end
          return false unless success

          # The write fired the cascade trigger, which holds the dataset row
          # until commit, so the version read now is final. If it moved since the
          # check, re-validate and rewrite the check columns; the version is
          # adjusted when the re-check changes whether the save has a tracked
          # change at all.
          if checked
            final = recheck_columns(state, row[:dataset_id], row[:label_config_version_id], checked)
            if final
              checked = final
              extra = version_adjustment(row, changes, has_tracked, final)
              write_check_columns(id, final.merge(extra))
              version = extra[:version] if extra.key?(:version)
            end
          end

          update_issue_stats(row[:entry_id]) if stats_changed || final

          tracked = changes.dup
          tracked << stamp_change(row, checked) if stamp_changed?(row, checked)
          unless tracked.empty?
            record_change!(id, op:, changes: tracked, version:, entry_id: row[:entry_id], project_id: row[:project_id])
          end
          true
        end
      end
    end

    def update!(id, attributes, scope: scoped(:update))
      with_metadata do
        annotation = find!(id)
        old_category = annotation.category

        add_metadata(
          project_id: annotation.project_id,
          dataset_id: annotation.dataset_id,
          entry_id: annotation.entry_id,
          old_category: old_category,
          shape_type: annotation.shape_type
        )

        super(id, attributes, scope:)
      end
    end

    # Soft-delete an annotation: set `deleted_at` / `deleted_by_email`, bump the
    # version and record a `deleted` history row. A second delete is a no-op —
    # it keeps the original `deleted_at` and `deleted_by_email`, writes nothing
    # and publishes no `deleted` event.
    event(name: "deleted")
    def soft_delete(id, deleted_by_email:)
      no_event do
        row = scoped(:delete).where(id:).for_update.first or raise Verse::Error::RecordNotFound, id
        next false if row[:deleted_at] # already deleted: no write, no history row, no event

        # Context for the `deleted` event (entry-stats listener).
        add_metadata(
          entry_id: row[:entry_id],
          dataset_id: row[:dataset_id],
          project_id: row[:project_id],
          shape_type: row[:shape_type]
        )
        update(id, { deleted_at: Time.now.utc, deleted_by_email: }, scope: scoped(:delete), op: :deleted) or
          raise Verse::Error::RecordNotFound, id
      end
    end

    # Restore a soft-deleted annotation: clear the tombstone, bump the version
    # and record a `restored` history row. A restore on a live annotation is a
    # no-op.
    event(name: "restored")
    def restore(id)
      no_event do
        row = scoped(:update).where(id:).for_update.first or raise Verse::Error::RecordNotFound, id
        next false if row[:deleted_at].nil? # live annotation: no write, no history row, no event

        # Context for the `restored` event: the entry-stats listener needs the
        # category, since a restored annotation counts again, and the shape
        # type, since a system shape never counts.
        add_metadata(
          entry_id: row[:entry_id],
          dataset_id: row[:dataset_id],
          project_id: row[:project_id],
          category: row[:category],
          shape_type: row[:shape_type]
        )
        update(id, { deleted_at: nil, deleted_by_email: nil }, scope: scoped(:update), op: :restored) or
          raise Verse::Error::RecordNotFound, id
      end
    end

    # Write (upsert) or delete a single annotation_shape row: a Hash value
    # upserts, nil deletes (idempotent — deleting a non-existent key succeeds
    # silently). Delegates to write_shapes, which publishes an updated event.
    def write_shape(annotation_id, key, value)
      raise Verse::Error::ValidationFailed, "key is required" if key.nil? || key.empty?

      unless value.nil? || value.is_a?(Hash)
        raise Verse::Error::ValidationFailed,
              "value must be null (to delete) or a Hash (to upsert)"
      end

      write_shapes(annotation_id, [{ key:, value: }])
    end

    # Write (upsert) or delete several annotation_shape rows as one write.
    # Locks the annotation row, so a concurrent soft-delete cannot slip between
    # the service's guard and this write. Publishes a `dataset:annotations:updated`
    # event via the decorated #touch_after_shape_write so the audit service
    # captures shape-only updates.
    #
    # The label configuration check reads only `shape_type`, `category` and
    # `properties`, none of which this write touches, so it re-checks only when
    # the annotation's checked version differs from the dataset's current one
    # (a version move while the tool was open). Returns the dataset's current
    # version so the tool can show a reload notice when it differs from the
    # version it loaded.
    def write_shapes(annotation_id, entries)
      now = Time.now.utc

      with_db_mode(:rw) do
        transaction do
          row = scoped(:update).where(id: annotation_id).for_update.first
          raise Verse::Error::RecordNotFound, annotation_id unless row

          if row[:deleted_at]
            raise Verse::Error::ValidationFailed,
                  "Cannot write shape to a deleted annotation"
          end

          keys = entries.map { |e| e[:key] }
          existing = client do |db|
            db[:annotation_shape].where(annotation_id:, key: keys).all
          end
          existing_by_key = existing.each_with_object({}) do |shape, out|
            out[shape[:key].to_s] = shape[:value]
          end

          old_shapes = {}
          new_shapes = {}

          entries.each do |entry|
            key = entry[:key].to_s
            value = entry[:value]

            old_shapes[key] = existing_by_key[key] if existing_by_key.key?(key)
            new_shapes[key] = value unless value.nil?
          end

          # Build the change list as if every key were part of shape_args, so
          # paths are shape_args.<key>... — history replay expects tiles under
          # shape_args. A new key gives +, a nil value on an existing key gives
          # -, a nil value on a key with no row gives nothing, and changed
          # values recurse.
          changes = AnnotationDiff.call(
            { shape_args: old_shapes },
            { shape_args: new_shapes }
          )

          if changes.empty?
            return { dataset_label_config_version_id: dataset_current_version(row[:dataset_id]) }
          end

          client do |db|
            entries.each do |entry|
              key = entry[:key]
              value = entry[:value]

              if value.nil?
                db[:annotation_shape].where(annotation_id:, key:).delete
              else
                db[:annotation_shape]
                  .insert_conflict(
                    target: %i[annotation_id key],
                    update: { value: ::Sequel.lit("EXCLUDED.value") }
                  )
                  .insert(annotation_id:, key:, value: ::Sequel.pg_jsonb(value))
              end
            end
          end

          # Touch the parent annotation's updated_at (the IDB sync mechanism
          # uses updated_at__gt) and bump version once for the whole call.
          # Context for the `updated` event (audit service).  Uses the
          # decorated #touch_after_shape_write so the event goes through
          # Verse's standard dispatch (honours no_event and, in production's
          # :on_commit mode, waits for the outermost transaction to commit).
          version = row[:version] + 1

          current_version = nil
          with_metadata do
            add_metadata(
              project_id: row[:project_id],
              dataset_id: row[:dataset_id],
              entry_id: row[:entry_id],
              shape_type: row[:shape_type]
            )

            touch_after_shape_write(annotation_id, { updated_at: now, version: }) or
              raise Verse::Error::RecordNotFound, annotation_id

            # The touch fired the cascade trigger, which holds the dataset row
            # until commit, so this read is final.
            current_version = dataset_current_version(row[:dataset_id])
            checked = nil
            if row[:label_config_checked_version_id] != current_version
              checked = check_columns_for(row, current_version, row[:label_config_version_id])
              write_check_columns(annotation_id, checked)
            end

            # write_shapes now publishes an `updated` event, but no listener
            # updates the issue stats, so they are still updated here, inside
            # the write's transaction, when the re-check changed the check
            # columns.
            update_issue_stats(row[:entry_id]) if checked

            tracked = changes.dup
            tracked << stamp_change(row, checked) if stamp_changed?(row, checked)

            record_change!(
              annotation_id,
              op: "updated",
              changes: tracked,
              version:,
              entry_id: row[:entry_id],
              project_id: row[:project_id]
            )
          end

          { dataset_label_config_version_id: current_version }
        end
      end
    end

    # Returns all distinct category IDs currently used by live (non-deleted)
    # annotations in the given dataset. Used to check if a re-added category
    # was previously in use.
    def distinct_annotation_categories(dataset_id)
      table.db[:annotations]
           .where(dataset_id: dataset_id, deleted_at: nil)
           .distinct(:category)
           .select_map(:category)
    end

    # ── Label configuration sweep ─────────────────────────────────────────────

    # The next batch of a dataset's live annotations, locked FOR UPDATE in id
    # order. `cursor` is the last id of the previous batch (nil for the first).
    # Runs under the caller's `SET LOCAL lock_timeout`, so a row a save holds
    # longer than that raises instead of blocking the sweep forever. No
    # SKIP LOCKED: the sweep must visit every row, so it waits for a row being
    # saved, like any writer.
    def sweep_batch(dataset_id:, cursor:, limit:)
      with_db_mode :rw do
        scope = table.where(dataset_id: dataset_id, deleted_at: nil).order(:id).limit(limit).for_update
        scope = scope.where { id > cursor } if cursor
        scope.select(
          :id,
          :version,
          :entry_id,
          :project_id,
          :shape_type,
          :category,
          :properties,
          :label_config_version_id,
          :label_config_checked_version_id,
          :label_config_issues,
          :label_config_has_errors
        ).all
      end
    end

    # Write a batch of check results set-based: one UPDATE for the check columns
    # (and the version bump for rows whose stamp changes), plus one INSERT ...
    # SELECT into annotation_changes for those rows. `changes` is a list of
    # `{ id:, version:, old_stamp:, stamp:, checked_version:, issues:,
    # has_errors:, bump: }`. Every write is guarded by `version = <version
    # read>`. No statement contains the text `updated_at`, so the trigger moves
    # it for written rows (the tool re-syncs them).
    def sweep_write(changes)
      return if changes.empty?

      with_db_mode :rw do
        client do |db|
          values = sweep_values_clause(changes.size)
          args = changes.flat_map do |change|
            [
              change[:id], change[:version], change[:old_stamp], change[:stamp],
              change[:checked_version], Verse::Sequel::JsonEncoder.encode(change[:issues]),
              change[:has_errors], change[:bump]
            ]
          end

          update = <<~SQL
            UPDATE annotations AS a
            SET label_config_version_id = v.stamp,
                label_config_checked_version_id = v.checked_version,
                label_config_issues = v.issues,
                label_config_has_errors = v.has_errors,
                version = a.version + v.bump
            FROM #{values}
            WHERE a.id = v.id AND a.version = v.version
          SQL

          insert = <<~SQL
            INSERT INTO annotation_changes
              (id, annotation_id, entry_id, project_id, account_id, account_email, op, version, changes, changed_at)
            SELECT uuid_generate_v7(), a.id, a.entry_id, a.project_id, NULL, NULL, 'updated', a.version,
                   jsonb_build_array(
                     jsonb_build_array('~', 'label_config_version_id', v.old_stamp::text, v.stamp::text)
                   ),
                   now()
            FROM annotations a
            JOIN #{values} ON a.id = v.id
            WHERE v.bump = 1
          SQL

          db.run(Sequel.lit(update, *args))
          db.run(Sequel.lit(insert, *args))
        end
      end
    end

    # Lock the rows a cascading delete will remove, in id order, so a delete
    # takes locks bottom-up (annotation -> entry -> dataset -> project) like a
    # save and a sweep batch, and can't deadlock with either. `conditions`
    # selects the rows (by entry, dataset or project); `scope` is the delete
    # scope.
    def lock_for_delete(conditions, scope: scoped(:delete))
      with_db_mode :rw do
        scope.where(conditions).order(self.class.primary_key).for_update.select(self.class.primary_key).all
      end
    end

    private

    # The VALUES clause for a sweep batch: one row of placeholders per change,
    # aliased to the columns the UPDATE and INSERT read.
    def sweep_values_clause(count)
      row = "(?::uuid, ?::integer, ?::uuid, ?::uuid, ?::uuid, ?::jsonb, ?::boolean, ?::integer)"
      "(VALUES #{Array.new(count, row).join(", ")}) " \
        "AS v(id, version, old_stamp, stamp, checked_version, issues, has_errors, bump)"
    end

    # Upsert the entry's label_config_issue.* keys (and the orphan_category.count
    # alias) from its live annotations, inside the caller's transaction.
    def update_issue_stats(entry_id)
      return if entry_id.nil?

      client { |db| LabelConfig::IssueStats.upsert(db, entry_id) }
    end

    # ── Label configuration check ─────────────────────────────────────────────

    # The dataset's current version id.
    def dataset_current_version(dataset_id)
      client { |db| db[:datasets].where(id: dataset_id).get(:label_config_version_id) }
    end

    # The parsed config for a version id, cached per version id (versions never
    # change within a release).
    def dataset_config(version_id)
      return {} if version_id.nil?

      cached = LabelConfigVersion::SchemaCache.config(version_id)
      return cached if cached

      config = client do |db|
        db[:label_config_versions].where(id: version_id).get(:labeling_configuration)
      end
      config = AnnotationDiff.normalize(config) || {}
      LabelConfigVersion::SchemaCache.store(version_id, config)
      config
    end

    # The `{shape_type:, category:, properties:}` the validator reads, from a
    # stored row merged with the incoming change (properties unwrapped from the
    # Sequel pg_json wrappers).
    def validator_state(state)
      {
        shape_type: state[:shape_type],
        category: state[:category],
        properties: AnnotationDiff.normalize(state[:properties])
      }
    end

    # Validate a state against a dataset version's config and return the four
    # check columns. `current_stamp` is the annotation's stamp before this save
    # (nil on create): the stamp is kept when the state has errors, and set to
    # the version when it passes.
    def check_columns_for(state, version_id, current_stamp)
      issues = AnnotationValidator.call(validator_state(state), dataset_config(version_id))
      has_errors = AnnotationValidator.errors?(issues)

      {
        label_config_version_id: has_errors ? current_stamp : version_id,
        label_config_checked_version_id: version_id,
        label_config_issues: issues,
        label_config_has_errors: has_errors
      }
    end

    # After a write, the cascade trigger holds the dataset row until commit, so
    # the version read now is final. If it moved since the check, re-validate
    # against it; otherwise return nil (no second write).
    def recheck_columns(state, dataset_id, current_stamp, checked)
      version_id = dataset_current_version(dataset_id)
      return nil if version_id == checked[:label_config_checked_version_id]

      check_columns_for(state, version_id, current_stamp)
    end

    # Whether the computed check columns differ from the stored ones.
    def check_columns_changed?(row, columns)
      CHECK_COLUMNS.any? { |key| json_value(row[key]) != json_value(columns[key]) }
    end

    def json_value(value)
      return nil if value.nil?

      JSON.parse(value.to_json)
    end

    def stamp_changed?(row, checked)
      checked && checked[:label_config_version_id] != row[:label_config_version_id]
    end

    def stamp_change(row, checked)
      ["~", "label_config_version_id", row[:label_config_version_id], checked[:label_config_version_id]]
    end

    # The version adjustment for the re-check's write: bump when the new check
    # introduces the save's only tracked change, revert when it removes it.
    def version_adjustment(row, changes, has_tracked, final)
      final_tracked = changes.any? || final[:label_config_version_id] != row[:label_config_version_id]
      return {} if final_tracked == has_tracked

      { version: final_tracked ? row[:version] + 1 : row[:version] }
    end

    def null_check_columns
      CHECK_COLUMNS.to_h { |key| [key, nil] }
    end

    def drop_non_column_attributes(attributes)
      attributes.reject { |key, _| NON_COLUMN_ATTRIBUTES.include?(key.to_sym) }
    end

    # Write the check columns directly (bypassing the `update` override, which
    # would run the check again). `encode` turns `label_config_issues` into jsonb.
    def write_check_columns(id, columns)
      update_impl(id, encode(columns), scope: scoped(:update))
    end

    # Touch the annotation row after a shape write and publish the `updated`
    # event through Verse's standard event decorator (which honours no_event
    # and, in production's :on_commit mode, waits for the outermost transaction
    # to commit). The attributes hash lands as args[0] in the event payload.
    event(name: "updated")
    def touch_after_shape_write(id, attributes)
      update_impl(id, attributes, scope: scoped(:update))
    end

    # Remove keys from `attributes[:shape_args]` that exist in annotation_shape
    # for this annotation — tile keys must live only in the child table, never
    # in the parent's jsonb column. Keys that already sit in the column are
    # dropped on the next write, with no history entry, since reads already
    # show the annotation_shape values; the live tile values are unaffected.
    def strip_shape_store_keys(attributes, shape_keys)
      return unless attributes[:shape_args].is_a?(Hash)
      return if shape_keys.empty?

      attributes[:shape_args] = attributes[:shape_args].reject { |k, _| shape_keys.include?(k.to_s) }
    end

    # The annotation_shape keys for this annotation, read fresh on every update.
    # They must not be memoized on the repository instance: a write_shapes that
    # runs between two updates adds a key to the child table, and a stale copy
    # from the earlier update would diff against the leaked key in the parent
    # column and record a spurious `-`.
    def shape_store_keys(id)
      client do |db|
        db[:annotation_shape]
          .where(annotation_id: id)
          .select_map(:key)
          .map(&:to_s)
      end
    end

    # The diff of the tracked fields that were written. The old side is the
    # locked row, sliced to the written keys, with the `annotation_shape` keys
    # dropped from its `shape_args` column (reads replace those keys with the
    # child-table values, so removing the leak is not a visible change and
    # records no entry). Identity keys come from the plugin manifests, keyed by
    # the row's shape_type — or the new one when the same write changes it.
    def diff_for_update(row, attributes, shape_keys)
      old_for_diff = row.slice(*attributes.keys.map(&:to_sym))

      if attributes.key?(:shape_args)
        # `row` comes from Sequel with the pg_json extension, so the jsonb
        # column is a JSONObject/JSONHash wrapper, not a plain Hash. Normalize
        # (which unwraps those) before rejecting, otherwise the leaked tile key
        # survives and records a spurious `-`.
        old_shape_args = AnnotationDiff.normalize(old_for_diff[:shape_args])
        if old_shape_args.is_a?(Hash)
          old_for_diff[:shape_args] = old_shape_args.reject do |k, _|
            shape_keys.include?(k.to_s)
          end
        end
      end

      identity_keys = AnnotationDiff::IdentityKeys.for(attributes.fetch(:shape_type, row[:shape_type]))
      AnnotationDiff.call(old_for_diff, attributes, identity_keys: identity_keys)
    end

    # Insert one history row, inside the write's transaction. `version` is the
    # integer the write just stored (1 for create, row[:version] + 1 otherwise).
    # Any failure here raises and rolls back the annotation write.
    def record_change!(annotation_id, op:, changes:, version:, entry_id:, project_id:) # rubocop:disable Naming/MethodParameterName
      client do |db|
        db[:annotation_changes].insert(
          id: UUIDv7.generate,
          annotation_id:,
          entry_id:,
          project_id:,
          account_id: change_actor_id,
          account_email: change_actor_email,
          op: op.to_s,
          version:,
          changes: Verse::Sequel::JsonEncoder.encode(changes),
          changed_at: Time.now.utc
        )
      end
    end

    # One `+` entry per tracked field that is not nil: shape_type, shape_args,
    # category, properties, metadata, label_config_version_id, and deleted_at /
    # deleted_by_email when a soft-deleted annotation is copied
    # (Entry::Service#duplicate_entries).
    TRACKED_CREATE_FIELDS = %i[
      shape_type shape_args category properties metadata label_config_version_id deleted_at deleted_by_email
    ].freeze

    def record_create_change!(annotation_id, attributes)
      changes = TRACKED_CREATE_FIELDS.filter_map do |field|
        value = attributes[field]
        next if value.nil?

        ["+", field.to_s, nil, value]
      end

      return if changes.empty?

      record_change!(
        annotation_id,
        op: "created",
        changes:,
        version: 1,
        entry_id: attributes[:entry_id],
        project_id: attributes[:project_id]
      )
    end

    # The only place that decides the actor of a history row: the repository
    # metadata's actor if present, else the auth context's account id; nil on
    # a system context. The id and email always come from the same source —
    # never mix the two.
    def change_actor
      if @metadata[:actor_account_id]
        [@metadata[:actor_account_id], @metadata[:actor_account_email]]
      else
        [auth_context.metadata[:id], auth_context.metadata[:email]]
      end
    end

    def change_actor_id
      change_actor[0]
    end

    def change_actor_email
      change_actor[1]
    end

    # Actions                       | Roles
    # read, create, update, delete  | project_owner, annotator, reviewer
    #
    # Info:
    # 1. project_owner can create, update and delete annotations
    # 2. annotator and reviewer project members can create, update, delete and read
    # annotations only for entries assigned to them

    def org_projects_condition
      org_ids = auth_context.custom_scopes[:org]
      return Sequel.lit("false") unless org_ids&.any?

      table.db[:projects]
           .where(organization_id: org_ids)
           .where(id: Sequel[:annotations][:project_id])
           .select(1).exists
    end

    query
    def user_project_scoped_condition(action)
      # Ignore create action as it will be handled in service layer
      return Sequel.lit("true") if action == :create

      account_id = auth_context.metadata[:id]

      scoped_fragment = <<-SQL
        EXISTS (
          SELECT 1
          FROM project_members pm
          WHERE pm.account_id = :account_id
            AND pm.project_id = annotations.project_id
            AND pm.disabled_at IS NULL
            AND (
              -- All with roles
              pm.role IN :with_roles OR
              (
                -- From assigned entries with roles
                pm.role IN :assigned_to_roles AND
                EXISTS (
                  SELECT 1
                  FROM entries e
                  WHERE e.id = annotations.entry_id
                    AND e.assigned_to_id = :account_id
                )
              )
            )
        )
      SQL

      case action
      when :read, :update, :delete
        Sequel.lit(
          scoped_fragment,
          account_id:,
          with_roles: %w[project_owner],
          assigned_to_roles: %w[annotator reviewer]
        )
      else
        raise Verse::Error::Unauthorized,
              "Permission denied for \"#{action}\" action on #{self.class.resource}"
      end
    end
  end
end

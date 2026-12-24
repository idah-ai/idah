# frozen_string_literal: true

module Dataset
  # A sweep that hasn't refreshed `syncing_stats_at` for this long is treated as
  # dead (worker killed, or its event never delivered). Sweeps refresh it every
  # EntryStats::Service::SYNCING_STATS_HEARTBEAT_EVERY seconds.
  SYNCING_STATS_STALE_AFTER = 180 # seconds

  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Datasets

    field :id, type: String, primary: true
    field :project_id, type: String, readonly: true

    field :name, type: String
    field :delivery_date, type: [Date, NilClass]
    field :labels, type: Array
    field :modality, type: String, readonly: true

    field :labeling_configuration, type: Hash
    field :feedback_configuration, type: Hash, readonly: true
    field :workflow_configuration, type: Hash

    # Input-only fields: the API accepts them, the repository drops them before
    # an insert or update, and they read as null in responses. Later steps
    # consume them (a template id or a config to move onto, and the base version
    # an optimistic save is based on).
    field :base_version_id, type: [String, NilClass]
    field :label_config_template_id, type: [String, NilClass]
    field :source_dataset_id, type: [String, NilClass]

    # The version the dataset points at, and a counter bumped on every move.
    # Both are set by the service, never by the client, so they are read-only
    # (the create schema still accepts read-only fields; the service overwrites
    # them).
    field :label_config_version_id, type: String, readonly: true
    field :label_config_generation, type: Integer, readonly: true

    # Computed from the version the dataset points at: its number, its owner
    # ("template" or "dataset"), the schema errors of its config, and whether
    # the template it uses has a newer version (false when archived).
    field :label_config_version_number, type: [Integer, NilClass], readonly: true
    field :label_config_version_owner, type: [String, NilClass], readonly: true
    field :label_config_schema_errors, type: Array, readonly: true do
      LabelConfigVersion::SchemaCache.errors(label_config_version_id, labeling_configuration || {})
    end
    field :label_config_newer_version_available, type: [TrueClass, FalseClass], readonly: true

    # Live valid / invalid / unchecked annotation counts, computed from the
    # check columns. Set only by GET /datasets/:id (never in the base query, so
    # lists and includes don't count annotations).
    field :label_config_valid_count, type: [Integer, NilClass], readonly: true
    field :label_config_invalid_count, type: [Integer, NilClass], readonly: true
    field :label_config_unchecked_count, type: [Integer, NilClass], readonly: true

    field :status, type: String, readonly: true
    field :progress, type: Float, readonly: true

    field :entries_total_count, type: Integer, readonly: true
    field :entries_completed_count, type: Integer, readonly: true
    field :entries_in_progress_count, type: Integer, readonly: true

    field :syncing_stats_at, type: [Time, NilClass], readonly: true, visible: false
    # True only while the sweep's heartbeat is recent, so a dead sweep stops
    # showing as syncing on its own.
    field :syncing_stats, type: [TrueClass], readonly: true do
      next false unless @fields[:syncing_stats] && syncing_stats_at

      syncing_stats_at > Time.now - SYNCING_STATS_STALE_AFTER
    end

    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true

    belongs_to :project, repository: "Project::Repository", foreign_key: :project_id

    belongs_to :label_config_version,
               repository: "LabelConfigVersion::Repository",
               foreign_key: :label_config_version_id

    has_many :entries, repository: "Entry::Repository", foreign_key: :dataset_id
    has_many :annotations, repository: "Annotation::Repository", foreign_key: :dataset_id
    has_many :note_feeds, repository: "NoteFeed::Repository", foreign_key: :dataset_id

    # Returns the set of configured category IDs from this dataset's
    # labeling_configuration. Flattens values[*][:id] across all tool-type keys.
    def configured_category_ids
      config = labeling_configuration || {}
      config.each_value.flat_map do |tool_config|
        next [] unless tool_config.is_a?(Hash)

        Array(tool_config[:values]).filter_map { |v| v[:id] }
      end
    end

    def entry_workflow
      Workflow::SimpleReviewAnnotationWorkflow
    end

    # `@fields` is frozen, so swap in a merged copy rather than mutating it.
    def label_config_counts=(counts)
      @fields = @fields.merge(counts)
    end
  end

  class Repository < Verse::Sequel::Repository
    include ActorEventMetadata

    self.table = "datasets"
    self.resource = Resource::Dataset::Datasets

    # Attributes that are not columns of `datasets`: the computed config and
    # version fields, and the input-only fields the API accepts. Dropped before
    # every insert and update.
    NON_COLUMN_ATTRIBUTES = %i[
      labeling_configuration
      base_version_id
      label_config_template_id
      source_dataset_id
      label_config_version_number
      label_config_version_owner
      label_config_schema_errors
      label_config_newer_version_available
      label_config_valid_count
      label_config_invalid_count
      label_config_unchecked_count
    ].freeze

    # Every read (find, index, included: [:dataset]) carries the config computed
    # from the version the dataset points at. There is no view; the subquery is
    # added here so every read path gets it. `update`, `delete` and `insert`
    # ignore the added select.
    def table
      super.select_all(:datasets).select_append(
        Sequel.lit(
          "(SELECT v.labeling_configuration FROM label_config_versions v " \
          "WHERE v.id = datasets.label_config_version_id)"
        ).as(:labeling_configuration),
        Sequel.lit(
          "(SELECT v.version FROM label_config_versions v " \
          "WHERE v.id = datasets.label_config_version_id)"
        ).as(:label_config_version_number),
        Sequel.lit(
          "(SELECT CASE WHEN v.template_id IS NOT NULL THEN 'template' ELSE 'dataset' END " \
          "FROM label_config_versions v WHERE v.id = datasets.label_config_version_id)"
        ).as(:label_config_version_owner),
        Sequel.lit(
          "COALESCE((SELECT (t.archived_at IS NULL AND v.version < " \
          "(SELECT MAX(v2.version) FROM label_config_versions v2 WHERE v2.template_id = v.template_id)) " \
          "FROM label_config_versions v JOIN label_config_templates t ON t.id = v.template_id " \
          "WHERE v.id = datasets.label_config_version_id), false)"
        ).as(:label_config_newer_version_available)
      )
    end

    def configured_categories(project_id:, dataset_ids: nil, by_dataset: false)
      collection = scoped(:read).where(Sequel[:datasets][:project_id] => project_id)
      collection = collection.where(Sequel[:datasets][:id] => dataset_ids) if dataset_ids
      expanded = collection
                 .select(Sequel[:datasets][:id].as(:id),
                         Sequel[:v][:labeling_configuration].as(:labeling_configuration))
                 .join(Sequel[:label_config_versions].as(:v),
                       Sequel[:v][:id] => Sequel[:datasets][:label_config_version_id])
                 .from_self(alias: :d)
                 .cross_join(Sequel.lit(<<~SQL))
                   LATERAL jsonb_each(
                     CASE WHEN jsonb_typeof(d.labeling_configuration) = 'object'
                          THEN d.labeling_configuration ELSE '{}'::jsonb END
                   ) AS tool(key, config)
                 SQL
                 .cross_join(Sequel.lit(<<~SQL))
                   LATERAL jsonb_array_elements(
                     CASE WHEN jsonb_typeof(tool.config->'values') = 'array'
                          THEN tool.config->'values' ELSE '[]'::jsonb END
                   ) AS item(value)
                 SQL
                 .where(Sequel.lit(<<~SQL))
                   jsonb_typeof(tool.config) = 'object'
                   AND jsonb_typeof(item.value) = 'object'
                   AND jsonb_typeof(item.value->'id') = 'string'
                   AND item.value->>'id' <> ''
                 SQL
                 .select(Sequel.lit("d.id AS dataset_id"),
                         Sequel.lit("item.value->>'id' AS category"),
                         Sequel.lit("COALESCE(NULLIF(item.value->>'label', ''), item.value->>'id') AS label"))
      columns = by_dataset ? %i[dataset_id category] : [:category]
      expanded.from_self(alias: :configured_category_rows).group(*columns)
              .select(
                *columns,
                Sequel.lit("CASE WHEN COUNT(DISTINCT label) = 1 THEN MIN(label) ELSE category END AS label")
              ).all
    end

    custom_filter :category_counts do |collection, value|
      conditions = EntryCategoryCount::Filter.parse(
        value, allowed: %i[category min_annotations_per_entry entries_gte total_gte]
      )

      if auth_context.can?(:read, self.class.resource) == :as_user
        owned_projects = ProjectMember::Repository.new(auth_context)
                                                  .owned_project_ids(auth_context.metadata[:id])
        raise Verse::Error::Unauthorized, "Project owner access required" unless owned_projects.any?

        collection = collection.where(project_id: owned_projects)
      end

      counts = EntryCategoryCount.without_system_shapes(collection.db[:entry_category_counts])
      conditions.each do |condition|
        category = condition[:category]
        if condition.key?(:entries_gte)
          minimum = condition.fetch(:min_annotations_per_entry, 1)
          collection = if minimum.zero?
                         collection.where(
                           Sequel.lit(
                             "(SELECT COUNT(*) FROM entries e WHERE e.dataset_id = datasets.id) >= ?",
                             condition[:entries_gte]
                           )
                         )
                       else
                         collection.where(
                           Sequel.lit(
                             "(SELECT COUNT(*) FROM (SELECT ecc.entry_id FROM ? ecc " \
                             "WHERE ecc.dataset_id = datasets.id AND ecc.category = ? GROUP BY ecc.entry_id " \
                             "HAVING SUM(ecc.count) >= ?) matching_entries) >= ?",
                             counts,
                             category,
                             minimum,
                             condition[:entries_gte]
                           )
                         )
                       end
        end
        next unless condition.key?(:total_gte)

        collection = collection.where(
          Sequel.lit(
            "COALESCE((SELECT SUM(ecc.count) FROM ? ecc " \
            "WHERE ecc.dataset_id = datasets.id AND ecc.category = ?), 0) >= ?",
            counts,
            category,
            condition[:total_gte]
          )
        )
      end
      collection
    end

    # Datasets whose current version belongs to the given template (any of its
    # versions). Lets a caller ask for "the datasets on this template" without
    # listing every version id, which grows with each template save.
    custom_filter :label_config_template_id do |collection, value|
      version_ids = collection.db[:label_config_versions].where(template_id: value).select(:id)
      collection.where(Sequel[:datasets][:label_config_version_id] => version_ids)
    end

    encoder :labeling_configuration, Verse::Sequel::JsonEncoder
    encoder :feedback_configuration, Verse::Sequel::JsonEncoder
    encoder :workflow_configuration, Verse::Sequel::JsonEncoder
    encoder :labels, Verse::Sequel::PgArrayEncoder

    query
    def delivery_breakdown(project_id:, day:, dataset_ids: nil)
      with_db_mode :r do
        # Non-completed Datasets in scope that have a delivery date.
        eligible = scoped(:read).where(project_id: project_id).exclude(status: "completed").exclude(delivery_date: nil)
        eligible = eligible.where(id: dataset_ids) if dataset_ids

        # Count each delivery category directly from the authorized Dataset scope.
        count = Sequel.function(:count, Sequel.lit("*"))
        row = eligible.select(
          count.filter(Sequel[:delivery_date] < day).as(:overdue),
          count.filter(delivery_date: day).as(:due_today),
          count.filter(delivery_date: day + 1).as(:due_tomorrow)
        ).first
        { overdue: row[:overdue].to_i, due_today: row[:due_today].to_i, due_tomorrow: row[:due_tomorrow].to_i }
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

    # Actions                | Roles
    # read                   | project_owner, annotator, reviewer
    # create, update, delete | project_owner
    #
    # Info:
    # 1. project_owner can create, update and delete datasets
    # 2. annotator and reviewer can only read datasets

    def org_projects_condition
      org_ids = auth_context.custom_scopes[:org]
      return Sequel.lit("false") unless org_ids&.any?

      table.db[:projects]
           .where(organization_id: org_ids)
           .where(id: Sequel[:datasets][:project_id])
           .select(1).exists
    end

    query
    def user_project_scoped_condition(action)
      # Ignore create action as it will be handled in service layer
      return Sequel.lit("true") if action == :create

      account_id = auth_context.metadata[:id]

      case action
      when :read
        scoped_fragment = <<-SQL
          EXISTS (
            SELECT 1
            FROM project_members pm
            WHERE pm.account_id = :account_id
              AND pm.project_id = datasets.project_id
              AND pm.disabled_at IS NULL
              AND (
                -- All with roles
                pm.role IN :with_roles OR
                -- Annotators can access only if they have entries assigned
                (
                  pm.role IN :annotator_roles
                  AND EXISTS (
                    SELECT 1
                    FROM entries e
                    WHERE e.dataset_id = datasets.id
                      AND e.assigned_to_id = :account_id
                  )
                ) OR
                -- Reviewers can access assigned and unassigned entries in review step
                (
                  pm.role IN :reviewer_roles
                  AND EXISTS (
                    SELECT 1
                    FROM entries e
                    WHERE e.dataset_id = datasets.id
                      AND (
                        e.assigned_to_id = :account_id OR
                        (e.wf_step = 'review' AND e.assigned_to_id IS NULL)
                      )
                  )
                )
              )
          )
        SQL

        Sequel.lit(
          scoped_fragment,
          account_id:,
          with_roles: %w[project_owner],
          annotator_roles: %w[annotator],
          reviewer_roles: %w[reviewer]
        )
      when :update, :delete
        scoped_fragment = <<-SQL
          EXISTS (
            SELECT 1
            FROM project_members pm
            WHERE pm.account_id = :account_id
              AND pm.project_id = datasets.project_id
              AND pm.disabled_at IS NULL
              AND pm.role IN :roles
          )
        SQL

        Sequel.lit(
          scoped_fragment,
          account_id:,
          roles: %w[project_owner]
        )
      else
        raise Verse::Error::Unauthorized,
              "Permission denied for \"#{action}\" action on #{self.class.resource}"
      end
    end

    def update_progress!(dataset_id)
      # Get counter values from the dataset record
      dataset = table.where(id: dataset_id).first

      return unless dataset

      total_entries = dataset[:entries_total_count]

      return pending!(dataset_id, 0.0) if total_entries.zero?

      completed_entries = dataset[:entries_completed_count]
      in_progress_entries = dataset[:entries_in_progress_count]

      submitted_entries = dataset[:entries_submitted_count]

      progress = completed_entries.to_f / total_entries

      if completed_entries >= total_entries
        completed!(dataset_id, progress)
      elsif in_progress_entries.positive? || completed_entries.positive? || submitted_entries.positive?
        in_progress!(dataset_id, progress)
      else
        pending!(dataset_id, progress)
      end
    end

    def create(attributes)
      with_metadata do
        add_metadata(
          project_id: attributes[:project_id]
        )

        super(attributes)
      end
    end

    def update!(id, attributes, scope: scoped(:update))
      with_metadata do
        dataset = find!(id)

        add_metadata(
          project_id: attributes[:project_id] || dataset.project_id,
          dataset_id: id
        )

        super(id, attributes, scope:)
      end
    end

    # Locks the dataset row for update (SELECT ... FOR UPDATE) within the
    # current transaction, then returns the hydrated record with decoded JSONB
    # columns. Used to serialize read-modify-write updates of
    # feedback_configuration so concurrent PATCHes cannot overwrite each
    # other's committed items. Must be called inside a transaction.
    def lock!(id, scope: scoped(:update))
      with_db_mode :rw do
        row = scope.where(self.class.primary_key => id).for_update.first

        raise Verse::Error::NotFound, "Dataset not found" unless row

        self.class.model_class.new(decode(row))
      end
    end

    # Locks every given dataset row FOR UPDATE in id order, then returns the
    # hydrated records. An apply locks all its targets before writing any of
    # them: locking and moving one at a time deadlocks with a save, because each
    # dataset write touches the project row through the triggers. Rows the
    # caller cannot update are not returned, so the caller can reject the whole
    # apply. Must be called inside a transaction.
    def lock_all!(ids, scope: scoped(:update))
      with_db_mode :rw do
        rows = scope.where(self.class.primary_key => ids)
                    .order(self.class.primary_key)
                    .for_update
                    .all

        rows.map { |row| self.class.model_class.new(decode(row)) }
      end
    end

    def delete!(id)
      with_metadata do
        dataset = find!(id)

        add_metadata(
          project_id: dataset.project_id,
          dataset_id: id
        )

        super(id)
      end
    end

    # The dataset's label_config_generation, read fresh (the sweep job compares
    # it to the generation it was queued for).
    def label_config_generation(dataset_id)
      client { |db| db[:datasets].where(id: dataset_id).get(:label_config_generation) }
    end

    # Bump the generation and mark the dataset as syncing, returning the new
    # generation. Used by the one-off check; a move does the same through
    # LabelConfigVersion::Service#move_dataset.
    def start_sweep!(dataset_id)
      no_event do
        client do |db|
          db[:datasets].where(id: dataset_id).update(
            label_config_generation: Sequel[:label_config_generation] + 1,
            syncing_stats: true,
            syncing_stats_at: Time.now
          )
        end
      end
      label_config_generation(dataset_id)
    end

    # Clear syncing_stats only when the generation still matches the job's, so a
    # newer sweep owns the flag.
    def clear_syncing_stats(dataset_id, generation)
      no_event do
        client do |db|
          db[:datasets]
            .where(id: dataset_id, label_config_generation: generation)
            .update(syncing_stats: false)
        end
      end
    end

    # Refresh the sweep heartbeat.
    def touch_syncing_stats(dataset_id)
      no_event do
        client { |db| db[:datasets].where(id: dataset_id).update(syncing_stats_at: Time.now) }
      end
    end

    # The dataset's live valid / invalid / unchecked annotation counts, computed
    # from the check columns. Returned only by GET /datasets/:id, never in the
    # base query. System shapes are excluded from the unchecked count: they are
    # not annotator-drawn annotations.
    def label_config_counts(dataset_id)
      row = client do |db|
        shapes = PluginSystem::SystemShapes.for_all.to_a
        shape_filter = if shapes.empty?
                         ""
                       else
                         "AND (annotations.shape_type IS NULL OR annotations.shape_type NOT IN " \
                         "(#{shapes.map { |shape| db.literal(shape) }.join(", ")}))"
                       end

        db[:annotations]
          .join(:datasets, id: Sequel[:annotations][:dataset_id])
          .where(Sequel[:annotations][:dataset_id] => dataset_id, Sequel[:annotations][:deleted_at] => nil)
          .select(
            Sequel.lit(
              "COUNT(*) FILTER (WHERE annotations.label_config_checked_version_id = datasets.label_config_version_id " \
              "AND annotations.label_config_has_errors = false)"
            ).as(:valid),
            Sequel.lit(
              "COUNT(*) FILTER (WHERE annotations.label_config_checked_version_id = datasets.label_config_version_id " \
              "AND annotations.label_config_has_errors = true)"
            ).as(:invalid),
            Sequel.lit(
              "COUNT(*) FILTER (WHERE (annotations.label_config_checked_version_id " \
              "IS DISTINCT FROM datasets.label_config_version_id " \
              "OR annotations.label_config_has_errors IS NULL) #{shape_filter})"
            ).as(:unchecked)
          ).first
      end
      {
        label_config_valid_count: row[:valid].to_i,
        label_config_invalid_count: row[:invalid].to_i,
        label_config_unchecked_count: row[:unchecked].to_i
      }
    end

    # Lock the rows a cascading delete will remove, in id order (see
    # Entry::Repository#lock_for_delete).
    def lock_for_delete(conditions, scope: scoped(:delete))
      with_db_mode :rw do
        scope.where(conditions).order(self.class.primary_key).for_update.select(self.class.primary_key).all
      end
    end

    event(name: "completed")
    def completed!(dataset_id, progress)
      no_event do
        update!(dataset_id, { progress: progress, status: "completed" })
      end
    end

    event(name: "in_progress")
    def in_progress!(dataset_id, progress)
      no_event do
        update!(dataset_id, { progress: progress, status: "in_progress" })
      end
    end

    event(name: "pending")
    def pending!(dataset_id, progress)
      no_event do
        update!(dataset_id, { progress: progress, status: "pending" })
      end
    end

    event(name: "duplicated")
    def duplicate(dataset_id, duping_dataset_id:, entry_ids: nil, with_annotations: false)
      # NOTE: just publish the event
    end

    protected

    # Insert the dataset row and, when the caller gave no version id, its own
    # version 1. The dataset id is generated here when a caller (a spec fixture)
    # gives none, instead of relying on the database default. The dataset row is
    # inserted first: the version -> dataset key is not deferred, while the
    # dataset -> version key is.
    def create_impl(attributes)
      with_db_mode :rw do
        attributes = attributes.dup
        id = attributes[:id] || UUIDv7.generate
        attributes[:id] = id

        config = attributes.delete(:labeling_configuration)
        attributes = drop_non_column_attributes(attributes)

        insert_version = attributes[:label_config_version_id].nil?
        if insert_version
          attributes[:label_config_version_id] = UUIDv7.generate
        end

        table.insert(attributes)

        if insert_version
          client do |db|
            db[:label_config_versions].insert(
              id: attributes[:label_config_version_id],
              dataset_id: id,
              version: 1,
              labeling_configuration: config || Sequel.pg_jsonb({})
            )
          end
        end

        id.to_s
      end
    end

    def update_impl(id, attributes, scope:)
      super(id, drop_non_column_attributes(attributes), scope:)
    end

    private

    def drop_non_column_attributes(attributes)
      attributes.reject { |key, _| NON_COLUMN_ATTRIBUTES.include?(key.to_sym) }
    end
  end
end

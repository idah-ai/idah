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
    field :workflow_name, type: String

    field :labeling_configuration, type: Hash
    field :feedback_configuration, type: Hash, readonly: true
    field :workflow_configuration, type: Hash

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

    # Workflow steps that wait for an external callback (e.g., QC auto-workflow).
    # Defined by the plugin's workflow Definition.external_steps, resolved
    # dynamically — never stored in the database.
    field :external_steps, type: Array, readonly: true do
      workflow = entry_workflow
      next [] unless workflow.respond_to?(:definition)

      definition = workflow.definition
      next [] unless definition.respond_to?(:external_steps)

      Array(definition.external_steps).map(&:to_s)
    rescue StandardError
      next []
    end

    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true

    belongs_to :project, repository: "Project::Repository", foreign_key: :project_id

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
      # Get workflow by workflow_name from the dataset
      # Falls back to default workflow if no workflow_name or workflow not found
      Workflow::Registry.get(workflow_name)
    end
  end

  class Repository < Verse::Sequel::Repository
    include ActorEventMetadata

    self.table = "datasets"
    self.resource = Resource::Dataset::Datasets

    def configured_categories(project_id:, dataset_ids: nil, by_dataset: false)
      collection = scoped(:read).where(project_id:)
      collection = collection.where(id: dataset_ids) if dataset_ids
      expanded = collection.select(:id, :labeling_configuration).from_self(alias: :d)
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

    event(name: "labeling_configuration_updated")
    def labeling_configuration_updated(dataset_id, changed_category_ids: [])
      no_event do
        add_metadata(
          dataset_id: dataset_id,
          changed_category_ids: changed_category_ids
        )
      end
    end
  end
end

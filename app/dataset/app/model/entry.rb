# frozen_string_literal: true

module Entry
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Entries

    field :id, type: String, primary: true
    field :project_id, type: String, readonly: true
    field :dataset_id, type: String, readonly: true

    field :priority, type: Integer

    field :wf_step, type: String # , readonly: true
    field :status, type: String # , readonly: true

    field :job_id, type: String

    field :resource, type: String

    field :name, type: String
    field :delivery_date, type: [Date, NilClass]

    field :assigned_to_id, type: [Integer, NilClass]
    field :assigned_to_email, type: [String, NilClass]
    field :submitted_by_id, type: [Integer, NilClass]
    field :submitted_by_email, type: [String, NilClass]
    field :reviewed_by_id, type: [Integer, NilClass]
    field :reviewed_by_email, type: [String, NilClass]

    field :reopened_by_id, type: [Integer, NilClass]
    field :reopened_by_email, type: [String, NilClass]

    field :time_tracking, type: [Hash, NilClass], readonly: true

    field :completed_at, type: [Time, NilClass], readonly: true
    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true

    belongs_to :dataset, repository: "Dataset::Repository", foreign_key: :dataset_id
    belongs_to :project, repository: "Project::Repository", foreign_key: :project_id

    # Resolve the project member by BOTH project_id and account_id, so an entry
    # only matches a membership in its OWN project. A plain account_id join (the
    # previous belongs_to) could pick up the same account's membership in an
    # unrelated project, leaking that row and showing a stray/stale assignee.
    def self.belongs_to_project_member(relation_name, foreign_key)
      relation relation_name, array: false do |collection, auth_context, sub_included|
        members = ProjectMember::Repository.new(auth_context).index(
          {
            account_id__in: collection.map { |entry| entry[foreign_key] }.compact.uniq,
            project_id__in: collection.map { |entry| entry[:project_id] }.uniq
          },
          included: sub_included
        )

        [
          members,
          ->(member) { "#{member[:project_id]}:#{member[:account_id]}" }, # index members by (project, account)
          ->(entry) { "#{entry[:project_id]}:#{entry[foreign_key]}" }     # look up by the entry's own project
        ]
      end
    end

    belongs_to_project_member :assigned_to, :assigned_to_id
    belongs_to_project_member :submitted_by, :submitted_by_id
    belongs_to_project_member :reviewed_by, :reviewed_by_id
    belongs_to_project_member :reopened_by, :reopened_by_id

    has_many :annotations, repository: "Annotation::Repository", foreign_key: :entry_id
    has_many :entry_stats, repository: "EntryStat::Repository", foreign_key: :entry_id
    has_many :entry_work_times, repository: "EntryWorkTime::Repository", foreign_key: :entry_id
  end

  class Repository < Verse::Sequel::Repository
    include ActorEventMetadata

    self.table = "entries"
    self.resource = Resource::Dataset::Entries

    encoder :time_tracking, Verse::Sequel::JsonEncoder

    query
    def summary(project_id:, dataset_ids: nil)
      with_db_mode :r do
        collection = scoped(:read).where(project_id: project_id)
        collection = collection.where(dataset_id: dataset_ids) if dataset_ids
        workflow = { status: %w[pending in_progress] }
        counts = {
          total: nil,
          completed: { status: "completed" },
          errored: { status: "errored" },
          processing: { status: "processing" },
          pending_annotation: { status: "pending", wf_step: "annotate" },
          pending_review: { status: "pending", wf_step: "review" },
          open: workflow,
          review: workflow.merge(wf_step: "review"),
          annotation: workflow.merge(wf_step: "annotate"),
          reviewing: Sequel.&(workflow.merge(wf_step: "review"), Sequel.~(assigned_to_id: nil)),
          annotating: Sequel.&(workflow.merge(wf_step: "annotate"), Sequel.~(assigned_to_id: nil))
        }
        collection.select(
          *counts.map do |name, condition|
            count = Sequel.function(:count, Sequel.lit("*"))
            (condition ? count.filter(condition) : count).as(name)
          end
        ).first
      end
    end

    query
    def completion_history(project_id:, timezone:, from: nil, to: nil, dataset_ids: nil)
      with_db_mode :r do
        # Currently completed Entries with known completion timestamps in the authorized scope.
        collection = scoped(:read).where(project_id: project_id, status: "completed").exclude(completed_at: nil)
        collection = collection.where(dataset_id: dataset_ids) if dataset_ids

        if from.nil? && to.nil?
          # Find the latest authorized completion's local date, or today's local date when unknown.
          latest_day = Sequel.lit(
            "COALESCE(((MAX(completed_at) AT TIME ZONE 'UTC') AT TIME ZONE ?)::date, " \
            "(CURRENT_TIMESTAMP AT TIME ZONE ?)::date)",
            timezone,
            timezone
          )
          end_date = collection.select(latest_day.as(:day)).first[:day]
          from = (end_date - 6).iso8601
          to = end_date.iso8601
        end

        # Convert inclusive local dates to half-open UTC bounds for the raw completed_at index.
        # completed_at stores UTC wall-clock values as timestamp without time zone.
        lower = Sequel.lit("(?::date::timestamp AT TIME ZONE ?) AT TIME ZONE 'UTC'", from, timezone)
        upper = Sequel.lit("((?::date + 1)::timestamp AT TIME ZONE ?) AT TIME ZONE 'UTC'", to, timezone)

        # Interpret stored timestamps as UTC, then group by the viewer's local calendar date.
        day = Sequel.lit("((entries.completed_at AT TIME ZONE 'UTC') AT TIME ZONE ?)::date", timezone)
        daily = collection.where { completed_at >= lower }.where { completed_at < upper }
                          .select(day.as(:day), Sequel.function(:count, Sequel.lit("*")).as(:count))
                          .group(day).order(day).all.to_h { |row| [row[:day].iso8601, row[:count]] }
        { from: from, to: to, daily: daily }
      end
    end

    custom_filter :category_count do |collection, value|
      conditions = EntryCategoryCount::Filter.parse(value, allowed: %i[category count_gte count_lte])
      raise Verse::Error::ValidationFailed, "Expected one category condition" unless conditions.one?

      condition = conditions.first
      condition[:count_gte] = 1 unless condition.key?(:count_gte) || condition.key?(:count_lte)
      counts = EntryCategoryCount.without_system_shapes(collection.db[:entry_category_counts])
      expression = "COALESCE((SELECT SUM(ecc.count) FROM ? ecc " \
                   "WHERE ecc.entry_id = entries.id AND ecc.category = ?), 0)"
      if condition.key?(:count_gte)
        collection = collection.where(
          Sequel.lit(
            "#{expression} >= ?",
            counts,
            condition[:category],
            condition[:count_gte]
          )
        )
      end
      if condition.key?(:count_lte)
        collection = collection.where(
          Sequel.lit(
            "#{expression} <= ?",
            counts,
            condition[:category],
            condition[:count_lte]
          )
        )
      end
      collection
    end

    custom_filter :participated do |collection, value|
      where_fragment = <<-SQL
        assigned_to_id = :account_id
        OR submitted_by_id = :account_id
        OR reviewed_by_id = :account_id
      SQL

      collection.where(Sequel.lit(where_fragment, account_id: value))
    end

    custom_filter :assigned do |collection, value|
      assigned = value.to_s.downcase == "true"

      if assigned
        collection.where(Sequel.lit("assigned_to_id IS NOT NULL"))
      else
        collection.where(Sequel.lit("assigned_to_id IS NULL"))
      end
    end

    { delivery_date__gte: :>=, delivery_date__lte: :<= }.each do |name, operator|
      custom_filter name do |collection, value|
        dataset_date = collection.db[:datasets].where(id: Sequel[:entries][:dataset_id]).select(:delivery_date)
        date = Sequel.function(:coalesce, Sequel[:entries][:delivery_date], dataset_date)
        collection.where(date.public_send(operator, value))
      end
    end

    def index_by_delivery_date(filters = {}, sort:, **options)
      with_db_mode :r do
        dataset_date = table.db[:datasets].where(id: Sequel[:entries][:dataset_id]).select(:delivery_date)
        date = Sequel.function(:coalesce, Sequel[:entries][:delivery_date], dataset_date)
        direction = Array(sort).first.start_with?("-") ? :desc : :asc
        scope = scoped(:read).order(
          Sequel.public_send(direction, date, nulls: :last),
          Sequel.public_send(direction, Sequel[:entries][:id])
        )
        # Keep the prepared ordering while reusing framework filtering and pagination.
        index(filters, scope: scope, sort: [], **options)
      end
    end

    def lock_next_id(dataset_id:, wf_step:, fallback_date: nil)
      account_id = auth_context.metadata[:id]
      raise Verse::Error::Unauthorized, "An account is required to claim an entry" unless account_id

      with_db_mode :rw do
        date = Sequel.function(:coalesce, :delivery_date, fallback_date)
        scoped(:read)
          .where(dataset_id: dataset_id, wf_step: wf_step, status: %w[pending in_progress])
          .where(Sequel.|({ assigned_to_id: account_id }, { assigned_to_id: nil, status: "pending" }))
          .order(
            Sequel.asc(Sequel.case({ { assigned_to_id: account_id } => 0 }, 1)),
            Sequel.asc(date, nulls: :last),
            Sequel.asc(:priority),
            Sequel.asc(:created_at),
            Sequel.asc(:id)
          )
          .for_update
          .skip_locked
          .get(:id)
      end
    end

    custom_filter :orphan_categories do |collection, value|
      present = value.to_s.downcase == "true"

      orphan_exists = <<-SQL
        EXISTS (
          SELECT 1 FROM entry_stats
          WHERE entry_stats.entry_id = entries.id
            AND entry_stats.key = 'orphan_category.count'
            AND entry_stats.value != '0'
        )
      SQL

      if present
        collection.where(Sequel.lit(orphan_exists))
      else
        collection.where(Sequel.lit("NOT (#{orphan_exists})"))
      end
    end

    # True when a live annotation of the entry is invalid: checked against the
    # dataset's current version with errors. Parses "true"/"false" the way
    # `orphan_categories` does.
    custom_filter :has_invalid_annotation do |collection, value|
      present = value.to_s.downcase == "true"

      invalid_exists = <<-SQL
        EXISTS (
          SELECT 1 FROM annotations a
          JOIN datasets d ON d.id = a.dataset_id
          WHERE a.entry_id = entries.id
            AND a.deleted_at IS NULL
            AND a.label_config_checked_version_id = d.label_config_version_id
            AND a.label_config_has_errors = true
        )
      SQL

      if present
        collection.where(Sequel.lit(invalid_exists))
      else
        collection.where(Sequel.lit("NOT (#{invalid_exists})"))
      end
    end

    # Lock the given entries FOR NO KEY UPDATE in id order. The sweep locks a
    # batch's entries before writing, so it never holds the dataset row while
    # waiting for an entry a save holds (which would deadlock with the save).
    def lock_for_sweep(entry_ids)
      with_db_mode :rw do
        table.where(id: entry_ids).order(:id).for_no_key_update.select(:id).all
      end
    end

    # Lock one entry FOR NO KEY UPDATE before the full stats recompute reads it,
    # so a concurrent annotation save can't have its issue keys overwritten.
    def lock_for_stats!(entry_id)
      with_db_mode :rw do
        table.where(id: entry_id).for_no_key_update.select(:id).first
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
    # read                   | project_owner, annotator(assigned), reviewer(assigned)
    # create, update, delete | project_owner
    #
    # Info:
    # 1. project_owner can create, update and delete entries
    # 2. annotator and reviewer can only read entries assigned to them

    def org_projects_condition
      org_ids = auth_context.custom_scopes[:org]
      return Sequel.lit("false") unless org_ids&.any?

      table.db[:projects]
           .where(organization_id: org_ids)
           .where(id: Sequel[:entries][:project_id])
           .select(1).exists
    end

    query
    def user_project_scoped_condition(action)
      # Ignore create action as it will be handled in service layer
      return Sequel.lit("true") if action == :create

      account_id = auth_context.metadata[:id]

      case action
      when :read, :submit
        scoped_fragment = <<-SQL
          EXISTS (
            SELECT 1
            FROM project_members pm
            WHERE pm.account_id = :account_id
              AND pm.project_id = entries.project_id
              AND pm.disabled_at IS NULL
              AND (
                -- All with roles
                pm.role IN :with_roles OR
                -- Annotators can access only assigned annotate-stage entries
                (
                  (pm.role IN :annotator_roles)
                  AND entries.assigned_to_id = :account_id
                ) OR
                -- Reviewers can access assigned and unassigned entries not submitted by themselves in review step
                (
                  (pm.role IN :reviewer_roles)
                  AND (
                    entries.assigned_to_id = :account_id OR
                    (
                      entries.wf_step = 'review' AND
                      entries.assigned_to_id IS NULL AND
                      entries.submitted_by_id != :account_id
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
              AND pm.project_id = entries.project_id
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

    def create(attributes)
      with_metadata do
        add_metadata(
          project_id: attributes[:project_id],
          dataset_id: attributes[:dataset_id]
        )

        super(attributes)
      end
    end

    def update!(id, attributes, scope: scoped(:update))
      with_metadata do
        entry = find!(id)

        add_metadata(
          project_id: attributes[:project_id] || entry.project_id,
          dataset_id: attributes[:dataset_id] || entry.dataset_id,
          entry_id: id
        )

        super(id, attributes, scope:)
      end
    end

    def delete!(id)
      with_metadata do
        entry = find!(id)

        add_metadata(
          project_id: entry.project_id,
          dataset_id: entry.dataset_id,
          entry_id: id
        )

        super(id)
      end
    end

    event(name: "selected")
    def select(id)
      no_event do
        transaction do
          entry = find!(id)

          if entry.status == "pending"
            update!(
              id,
              {
                assigned_to_id: auth_context.metadata[:id],
                assigned_to_email: auth_context.metadata[:email],
                status: "in_progress"
              },
              scope: scoped(:read)
            )
          end
        end
      end
    end

    event(name: "assigned")
    def assign(id, assigned_to_id, assigned_to_email)
      entry = find!(id)

      add_metadata(
        project_id: entry.project_id,
        dataset_id: entry.dataset_id,
        entry_id: id
      )

      no_event do
        transaction do
          update!(id, { assigned_to_id:, assigned_to_email:, status: "in_progress" })
        end
      end
    end

    event(name: "unassigned")
    def unassign(id)
      entry = find!(id)

      add_metadata(
        project_id: entry.project_id,
        dataset_id: entry.dataset_id,
        entry_id: id
      )

      no_event do
        transaction do
          update!(id, { assigned_to_id: nil, assigned_to_email: nil, status: "pending" })
        end
      end
    end

    event(name: "reopened")
    def reopen(id, attributes)
      entry = find!(id)

      add_metadata(
        project_id: entry.project_id,
        dataset_id: entry.dataset_id,
        entry_id: id
      )

      no_event do
        transaction do
          update!(id, attributes, scope: scoped(:update))
        end
      end
    end

    event(name: "submitted")
    def submit(id, attributes)
      entry = find!(id)

      add_metadata(
        project_id: attributes[:project_id] || entry.project_id,
        dataset_id: attributes[:dataset_id] || entry.dataset_id,
        entry_id: id,
        submission_type: entry.wf_step
      )

      no_event do
        transaction do
          # Use read scope when updating as anyone with read access can submit
          update!(id, attributes, scope: scoped(:read))
        end
      end
    end

    event(name: "errored")
    def error(id, attributes)
      entry = find!(id)

      add_metadata(
        project_id: attributes[:project_id] || entry.project_id,
        dataset_id: attributes[:dataset_id] || entry.dataset_id,
        entry_id: id
      )

      no_event do
        transaction do
          update!(id, attributes)
        end
      end
    end

    def mark_entries_status_as(job_id, status)
      entry = find_by!({ job_id: job_id, status: "processing" })

      transaction do
        update!(entry.id, { status: })
      end
    end

    # Persist the combined per-step time cache without emitting an event.
    # Called from TimeTracking.recompute_entry_cache via a system repository.
    def update_time_tracking(entry_id, time_tracking)
      no_event do
        table.where(id: entry_id).update(
          time_tracking: time_tracking.nil? ? nil : Sequel.pg_jsonb(time_tracking),
          updated_at: Time.now
        )
      end
    end

    # Custom sort handler for `total_time_spent` — sums all values in the
    # `time_tracking` JSONB column.  Non-tts keys are quoted as safe identifiers
    # (same mechanism as the parent's prepare_ordering).  Only the hardcoded
    # CASE expression uses raw SQL.  The original sort order is preserved.
    def prepare_ordering(query, sort)
      sort = (sort.is_a?(String) ? sort.split(",") : Array(sort)).dup

      # Fast path: no total_time_spent — delegate entirely to super.
      unless sort.any? { |x| x.delete_prefix("-") == "total_time_spent" }
        return super(query, sort)
      end

      # Build each ORDER BY part in the original sort order — safe identifiers
      # for non-tts columns, hardcoded CASE expression for tts.
      parts = sort.map { |x|
        if x.delete_prefix("-") == "total_time_spent"
          ascending = !x.start_with?("-")
          # Hardcoded CASE expression — never user input.
          ::Sequel.lit(
            "CASE WHEN entries.time_tracking IS NOT NULL " \
            "THEN (SELECT SUM((value)::integer) " \
            "FROM jsonb_each_text(entries.time_tracking)) END " \
            "#{ascending ? "ASC" : "DESC"} NULLS LAST"
          )
        else
          # Safe: replicate super's quoting — convert to a quoted identifier.
          column = x.delete_prefix("-")
          direction = x.start_with?("-") ? :desc : :asc
          if column.include?(".")
            tbl, col = column.split(".", 2)
            ::Sequel.send(direction, ::Sequel.qualify(tbl.to_sym, col.to_sym))
          else
            ::Sequel.send(direction, column.to_sym)
          end
        end
      }

      # Append -entries.id tiebreaker when total_time_spent is sorted without explicit id.
      has_id = sort.any? { |x| x.delete_prefix("-") == "id" }
      has_tts = sort.any? { |x| x.delete_prefix("-") == "total_time_spent" }
      if has_tts && !has_id
        parts << ::Sequel.desc(::Sequel.qualify(:entries, :id))
      end

      query.order(*parts)
    end

    private

    def add_event_metadata(**opts)
      add_metadata(
        actor_account_id: auth_context.metadata[:id],
        actor_account_email: auth_context.metadata[:email],
        actor_account_role_name: auth_context.metadata[:role],
        **opts
      )
    end
  end
end

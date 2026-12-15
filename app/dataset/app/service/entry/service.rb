# frozen_string_literal: true

require "tzinfo"

module Entry
  class Service < Verse::Service::Base
    include CategoryCounts::Query

    use entries: Entry::Repository,
        datasets: Dataset::Repository,
        projects: Project::Repository,
        project_members: ProjectMember::Repository,
        annotations: Annotation::Repository,
        note_feeds: NoteFeed::Repository,
        category_count_rows: EntryCategoryCount::Repository,
        entry_work_times: EntryWorkTime::Repository
    use_system system_datasets_repo: Dataset::Repository,
               system_entries_repo: Entry::Repository,
               system_annotations_repo: Annotation::Repository,
               system_note_feeds_repo: NoteFeed::Repository,
               system_entry_time_slots_repo: EntryTimeSlot::Repository,
               system_entry_work_times_repo: EntryWorkTime::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      keys = sort.is_a?(String) ? sort.split(",") : sort
      method = if keys.is_a?(Array) && keys.length == 1 &&
                  %w[delivery_date -delivery_date].include?(keys.first)
                 :index_by_delivery_date
               else
                 :index
               end
      entries.public_send(
        method,
        filter,
        included:,
        page:,
        items_per_page:,
        sort:,
        query_count:
      )
    end

    def summary(filters)
      filters = filters.transform_keys(&:to_sym)
      project_id = filters[:project_id]
      dataset_ids = filters[:dataset_id]
      dataset_ids = validate_dashboard_scope(project_id, dataset_ids)
      entries.summary(project_id: project_id, dataset_ids: dataset_ids)
    end

    def completion_history(filters, timezone:, from: nil, to: nil)
      if from.nil? != to.nil?
        raise Verse::Error::ValidationFailed, "Provide both from and to, or neither"
      end

      if from
        start_date = Date.iso8601(from)
        end_date = Date.iso8601(to)
        unless start_date.iso8601 == from && end_date.iso8601 == to && (end_date - start_date).to_i.between?(0, 365)
          raise Verse::Error::ValidationFailed, "Select a valid date range of up to 366 days"
        end
      end

      TZInfo::Timezone.get(timezone)
      filters = filters.transform_keys(&:to_sym)
      project_id = filters.fetch(:project_id)
      dataset_ids = validate_dashboard_scope(project_id, filters[:dataset_id])
      entries.completion_history(
        project_id: project_id,
        dataset_ids: dataset_ids,
        from: from,
        to: to,
        timezone: timezone
      )
    rescue Date::Error, TZInfo::InvalidTimezoneIdentifier
      raise Verse::Error::ValidationFailed, "Invalid completion date range or timezone"
    end

    private def validate_dashboard_scope(project_id, dataset_ids)
      projects.find!(project_id)
      return unless dataset_ids

      ids = dataset_ids.uniq
      records = datasets.index({ project_id: project_id, id: ids }, items_per_page: 100)
      unless records.length == ids.length
        raise Verse::Error::ValidationFailed, "Datasets are not available in this Project"
      end

      ids
    end

    def select_next(dataset_id:, wf_step:)
      dataset = datasets.find!(dataset_id)
      entries.with_db_mode(:rw) do
        entries.transaction do
          id = entries.lock_next_id(dataset_id: dataset_id, wf_step: wf_step, fallback_date: dataset.delivery_date)
          next unless id

          select(id)
        end
      end
    end

    def show(id, included: [])
      entries.find!(id, included:)
    end

    def create(record)
      attributes = record.attributes

      # Validate required relationships and fields
      unless record.dataset
        raise Verse::Error::ValidationFailed,
              "dataset relationship is required to create an entry"
      end

      unless attributes[:resource]
        raise Verse::Error::ValidationFailed,
              "resource field is required to create an entry"
      end

      # Ensure entry with same resource does not already exist
      if entries.find_by({ resource: attributes[:resource] })
        raise Verse::Error::ValidationFailed,
              "Entry with resource #{attributes[:resource]} already exists"
      end

      # Organization Owner can find the dataset in their scope
      # Project Owner can find the dataset in their projects
      # Annotator and Reviewer can find the dataset only if entry is assigned to them
      dataset = datasets.find(record.dataset.id)

      unless dataset
        raise Verse::Error::ValidationFailed,
              "dataset not found to create an entry"
      end

      # Creating an entry requires effective rank >= project_owner on the project.
      ensure_project_owner!(dataset.project_id)

      # Assign attributes
      attributes[:id] = record.id || UUIDv7.generate
      attributes[:project_id] = dataset.project_id
      attributes[:dataset_id] = dataset.id
      DeliveryDate.validate!(attributes)
      attributes[:delivery_date] = dataset.delivery_date unless attributes.key?(:delivery_date)

      entries.transaction do
        id = entries.create(attributes)
        entries.find!(id)
      end
    end

    def mark_entries_status_as(job_id, status)
      entries.transaction do
        entry = entries.find_by!({ job_id:, status: "processing" })
        entries.mark_entries_status_as(job_id, status)
        system_datasets_repo.update_progress!(entry.dataset_id)
      end
    end

    def complete_entry_processing(job_id)
      system_entries_repo.transaction do
        entry = system_entries_repo.find_by!({ job_id:, status: "processing" }, included: [:dataset])
        entry_workflow = entry.dataset.entry_workflow.new(system_entries_repo, entry)
        entry_workflow.submit!
        system_datasets_repo.update_progress!(entry.dataset.id)
      end
    end

    def update(record)
      entries.transaction do
        attributes = record.attributes
        current = nil
        needs_rollup = false

        if attributes.key?(:delivery_date) || attributes.key?(:wf_step)
          current = entries.find!(record.id)
          DeliveryDate.validate!(attributes, current.delivery_date) if attributes.key?(:delivery_date)
          needs_rollup = attributes.key?(:wf_step) && attributes[:wf_step] != current.wf_step
        end

        entries.update!(record.id, attributes)
        rollup_entry_step!(current.id, current.wf_step) if needs_rollup
        entries.find!(record.id)
      end
    end

    def delete(id)
      entries.transaction do
        entry = entries.find!(id)
        if %w[in_progress completed].include?(entry.status)
          raise Verse::Error::Unauthorized, "Unable to delete in progress or completed entry"
        end

        dataset_id = entry.dataset_id
        entries.delete!(id)
        system_datasets_repo.update_progress!(dataset_id)
      end
    end

    def assign_member(id, assigned_to_id)
      entries.transaction do
        entry = entries.find!(id)
        member = project_members.find_by({ account_id: assigned_to_id, project_id: entry.project_id })
        entries.assign(id, assigned_to_id, member&.email)
        system_datasets_repo.update_progress!(entry.dataset_id)
        entries.find!(id)
      end
    end

    def unassign_member(id)
      entries.transaction do
        entries.unassign(id)
        entry = entries.find!(id)
        system_datasets_repo.update_progress!(entry.dataset_id)
        entry
      end
    end

    def select(entry_id)
      entries.transaction do
        account_id = auth_context.metadata[:id]
        entry = entries.find!(entry_id)

        if entry.assigned_to_id && entry.assigned_to_id != account_id
          raise Verse::Error::Unauthorized,
                "You are not assigned to this entry"
        end

        entries.select(entry.id)

        TimeTracking.safe_touch(
          entry_repo: entries,
          slot_repo: system_entry_time_slots_repo,
          work_repo: entry_work_times,
          entry_id: entry.id,
          account_id: account_id,
          email: auth_context.metadata[:email]
        )

        system_datasets_repo.update_progress!(entry.dataset_id)
        entries.find!(entry.id)
      end
    end

    # Fire-and-forget activity ping. Updates time-tracking slots for the
    # current user if they are the assignee and the step is trackable.
    def notify_activity(entry_id)
      entries.find!(entry_id)

      TimeTracking.safe_touch(
        entry_repo: entries,
        slot_repo: system_entry_time_slots_repo,
        work_repo: entry_work_times,
        entry_id: entry_id,
        account_id: auth_context.metadata[:id],
        email: auth_context.metadata[:email]
      )

      { data: { attributes: { accepted: true } } }
    end

    def submit(entry_id, **opts)
      # check self reviewing here, reject
      entries.transaction do
        entry = entries.find!(entry_id, included: [:dataset, :annotations])
        entry_workflow = entry.dataset.entry_workflow.new(entries, entry, **opts)
        entry_workflow.submit!

        rollup_entry_step!(entry.id, entry.wf_step)

        # Update dataset progress after entry status change
        # Use system dataset repo to avoid permission issues with update
        system_datasets_repo.update_progress!(entry.dataset.id)

        # Use system entry repo as annotator/reviewer may not have read access after submission
        system_entries_repo.find!(entry.id, included: [:dataset])
      end
    end

    def error(entry_id, **opts)
      entries.transaction do
        entry = entries.find!(entry_id, included: [:dataset])

        entry_workflow = entry.dataset.entry_workflow.new(entries, entry, **opts)

        entry_workflow.error!
        entries.error(
          entry.id,
          {
            wf_step: entry_workflow.aasm.current_state.to_s,
            status: "errored"
          }
        )

        rollup_entry_step!(entry.id, entry.wf_step)

        # Update dataset progress after entry status change
        # Use system dataset repo to avoid permission issues with update
        system_datasets_repo.update_progress!(entry.dataset.id)

        entries.find!(entry.id, included: [:dataset])
      end
    end

    def reopen(entry_id, target_step:)
      entries.transaction do
        entry = entries.find!(entry_id, included: [:dataset])

        unless entry.status == "completed"
          raise Verse::Error::ValidationFailed, "Only completed entries can be reopened"
        end

        workflow = entry.dataset.entry_workflow.new(entries, entry)
        target = target_step.to_s

        unless workflow.reopenable_steps.map(&:to_s).include?(target)
          raise Verse::Error::ValidationFailed, "Invalid reopen target step \"#{target}\""
        end

        entries.reopen(
          entry.id,
          {
            wf_step: target,
            status: "pending",
            assigned_to_id: nil,
            assigned_to_email: nil,
            reopened_by_id: auth_context.metadata[:id],
            reopened_by_email: auth_context.metadata[:email]
          }
        )

        # Dataset status changes to in_progress if
        # it was previously completed.
        system_datasets_repo.update_progress!(entry.dataset_id)

        entries.find!(entry.id, included: [:dataset])
      end
    end

    def reopen_targets(entry_id)
      entry = entries.find!(entry_id, included: [:dataset])

      entry.dataset.entry_workflow.new(entries, entry).reopenable_steps.map(&:to_s)
    end

    def unassign_account_entries(account_id, project_id)
      system_entries_repo.chunked_index({ assigned_to_id: account_id, project_id: }).each do |entry|
        system_entries_repo.unassign(entry.id)
      end
    end

    def duplicate_entries(dataset_id, duping_dataset_id:, entry_ids: nil, with_annotations: false)
      dataset = datasets.find(dataset_id)

      unless dataset
        raise Verse::Error::ValidationFailed,
              "dataset not found to duplicate entries"
      end

      # Creating an entry requires effective rank >= project_owner on the project.
      ensure_project_owner!(dataset.project_id)

      duping_entries = if entry_ids
                         # INFO: also filter with duping_dataset_id to ensure the entries are in the duping dataset
                         system_entries_repo.chunked_index({ id: entry_ids, dataset_id: duping_dataset_id })
                       else
                         system_entries_repo.chunked_index({ dataset_id: duping_dataset_id })
                       end

      duping_entries.each do |duping_entry|
        # Skip sources whose media is still processing — duplicating them would
        # mean riding the original's in-flight job, which we deliberately avoid.
        # Only already-processed entries (media job done, advanced off "start")
        # are duplicated; their media is reused via the shared resource so no new
        # processing job runs (no created event).
        next if duping_entry.status == "processing"

        now = Time.now
        entry_id = UUIDv7.generate
        attributes = {
          **duping_entry.fields,
          delivery_date: nil,
          id: entry_id,
          project_id: duping_entry.project_id,
          dataset_id: dataset_id,
          job_id: duping_entry.job_id,
          wf_step: "start",
          status: "pending",
          assigned_to_id: nil,
          submitted_by_id: nil,
          reviewed_by_id: nil,
          created_at: now,
          updated_at: now,
        }

        begin
          entries.transaction do
            # No event: a duplicate must never trigger its own processing job.
            entries.no_event { entry_id = entries.create(attributes) }

            # Advance the duplicate off "start" right away — its media is already
            # processed, so we drive the workflow instead of waiting on a job.
            entry = system_entries_repo.find!(entry_id, included: [:dataset])
            entry.dataset.entry_workflow.new(system_entries_repo, entry).submit!
            system_datasets_repo.update_progress!(entry.dataset_id)

            if with_annotations
              annotations.chunked_index({ entry_id: duping_entry.id }).each do |annotation|
                annotations.create(
                  {
                    **annotation.fields,
                    id: UUIDv7.generate,
                    project_id: duping_entry.project_id,
                    dataset_id: dataset_id,
                    entry_id: entry_id,
                    created_at: now,
                    updated_at: now,
                  }
                )
              end
            end
          end
        rescue StandardError => e
          # Best-effort duplication: skip the failed entry and continue the batch.
          Verse.logger&.error do
            "duplicate_entries: skipped source entry #{duping_entry.id}: #{e.message}"
          end
          next
        end
      end
    end

    def workflow_callback(entry_id, payload)
      entries.transaction do
        entry = system_entries_repo.find!(entry_id, included: [:dataset, :annotations])

        # Validate callback token from workflow_configuration keyed by current wf_step
        wf_config = entry.dataset.workflow_configuration || {}
        step_config = wf_config[entry.wf_step.to_sym] || wf_config[entry.wf_step] || {}
        expected_tok = step_config[:callback_token] || step_config["callback_token"]

        if expected_tok && payload[:token] != expected_tok
          raise Verse::Error::Unauthorized, "Invalid or missing callback token"
        end

        # Apply annotation updates from external app
        (payload[:annotations] || []).each do |raw_anno|
          anno_data = raw_anno.transform_keys(&:to_sym)
          existing = entry.annotations.find { |a| a.id == anno_data[:id] }
          if existing
            system_annotations_repo.update!(
              existing.id,
              {
                shape_type: anno_data[:shape_type] || existing.shape_type,
                shape_args: anno_data[:shape_args] || existing.shape_args,
                category: anno_data[:category] || existing.category,
                metadata: (existing.metadata || {}).merge(anno_data[:metadata] || {})
              }
            )
          else
            system_annotations_repo.create(
              id: UUIDv7.generate,
              entry_id: entry.id,
              project_id: entry.project_id,
              dataset_id: entry.dataset_id,
              shape_type: anno_data[:shape_type] || "",
              shape_args: anno_data[:shape_args] || {},
              category: anno_data[:category] || "",
              metadata: anno_data[:metadata] || {},
              created_by_email: "external-service@idah.local"
            )
          end
        end

        # Create note_feeds from external app feedback
        (payload[:notes] || []).each do |raw_note|
          note_data = raw_note.transform_keys(&:to_sym)
          system_note_feeds_repo.create(
            id: UUIDv7.generate,
            entry_id: entry.id,
            project_id: entry.project_id,
            dataset_id: entry.dataset_id,
            annotation_id: note_data[:annotation_id],
            anchor_type: note_data[:anchor_type] || "external",
            position: note_data[:position],
            status: "pending",
            content_md: note_data[:body] || note_data[:content_md] || "",
            created_by_email: "external-service@idah.local"
          )
        end

        # Advance workflow via dedicated callback event
        # Pass whether the callback included notes so the workflow can decide
        # whether to return to annotate (for fixes) or go to review.
        notes = payload[:notes]
        has_notes = notes.is_a?(Array) && notes.any?
        entry_workflow = entry.dataset.entry_workflow.new(
          system_entries_repo, entry, has_notes: has_notes
        )
        entry_workflow.resolve_external!

        system_datasets_repo.update_progress!(entry.dataset.id)
        system_entries_repo.find!(entry.id, included: [:dataset])
      end
    end

    private

    # Central rollup for any operation that leaves a workflow step: submit,
    # error, and bare wf_step patches via update.  Finalizes open sessions on
    # the leaving step, purges their slots, and refreshes the entry cache.
    def rollup_entry_step!(entry_id, wf_step, submitted_at: Time.now)
      TimeTracking.rollup(
        slot_repo: system_entry_time_slots_repo,
        work_repo: system_entry_work_times_repo,
        system_entries_repo: system_entries_repo,
        entry_id: entry_id,
        wf_step: wf_step,
        submitted_at: submitted_at
      )
    end

    # Creating an entry requires effective rank >= project_owner on the project.
    # Decides on the resolver so an org_owner with a membership on a foreign
    # project is evaluated with their membership role.
    def ensure_project_owner!(project_id)
      effective_rank = ProjectAccess::Service.effective_rank(
        auth_context, project_id, action: :create, resource: entries.class.resource
      )
      return if effective_rank && effective_rank >= RoleHierarchy.rank("project_owner")

      raise Verse::Error::Unauthorized,
            "You do not have permission to create entry on this project"
    end
  end
end

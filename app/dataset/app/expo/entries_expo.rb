# frozen_string_literal: true

class EntriesExpo < BaseExpo
  http_path "/entries"

  use_service Entry::Service

  desc <<~MD
    Entries represent individual data items within a dataset
    that can be assigned, annotated, and tracked through workflow stages.
  MD

  expose on_http(:get, "/category_counts") do
    input do
      field? :filter, Hash, default: {}
      field? :group_by, String, default: "category"
      field? :page, Hash, default: {}
    end
  end
  def category_counts
    rows, more = service.category_counts(params[:filter], group_by: params[:group_by], page: params[:page])
    category_count_response(rows, Resource::Dataset::CategoryCounts, more)
  end

  expose on_http(:get, "/total_category_counts") do
    input do
      field? :filter, Hash, default: {}
      field? :group_by, String, default: "project"
      field? :page, Hash, default: {}
    end
  end
  def total_category_counts
    rows, more = service.total_category_counts(params[:filter], group_by: params[:group_by], page: params[:page])
    category_count_response(rows, Resource::Dataset::TotalCategoryCounts, more)
  end

  def category_count_response(rows, type, more)
    server.content_type "application/vnd.api+json"
    server.halt 200,
                JSON.generate(
                  data: rows.map { |row|
                    { type:, id: row.id, attributes: row.to_h.except(:id).compact }
                  },
                  meta: { more: }
                )
  end

  expose on_http(:get, "/summary") do
    desc "Exact Dashboard Entry counts for a Project and optional Datasets"
    input do
      field :filter, Schemas::ProjectDatasetFilter
    end
    output do
      field :meta, Hash
    end
  end
  def summary
    counts = service.summary(params[:filter])
    server.content_type "application/vnd.api+json"
    server.halt 200, JSON.generate(meta: counts)
  end

  expose on_http(:get, "/completion_history") do
    desc "Daily currently completed Entry counts in the viewer's timezone"
    input do
      field :filter, Schemas::ProjectDatasetFilter
      field? :from, String
      field? :to, String
      field :tz, String
    end
    output do
      field :meta, Hash
    end
  end
  def completion_history
    history = service.completion_history(
      params[:filter], from: params[:from], to: params[:to], timezone: params[:tz]
    )
    server.content_type "application/vnd.api+json"
    server.halt 200, JSON.generate(meta: history.merge(timezone: params[:tz]))
  end

  json_api Entry::Record do
    allowed_included "dataset",
                     "dataset.project",
                     "assigned_to",
                     "submitted_by",
                     "reviewed_by",
                     "reopened_by",
                     "entry_stats",
                     "entry_work_times"
    show
    index do
      allowed_filters :id__in,
                      :resource__match,
                      :status__in,
                      :priority__in,
                      :assigned_to_id,
                      :assigned_to_id__eq,
                      :assigned_to_id__in,
                      :assigned,
                      :assigned_to_email__match,
                      :wf_step__in,
                      :participated,
                      :name__match,
                      :delivery_date__gte,
                      :delivery_date__lte,
                      :orphan_categories,
                      :category_count
    end
    create do
      authorized_relationships dataset: [:link]
    end
    update
    delete
  end

  expose on_http(:post, "/next") do
    desc "Claim the next eligible entry"
    input do
      field(:dataset_id, String).filled
      field(:wf_step, String).filled
    end
    output do
      field :data, [Hash, NilClass]
    end
  end
  def select_next
    service.select_next(dataset_id: params[:dataset_id], wf_step: params[:wf_step])
  end

  expose on_http(:patch, "/:id/assign") do
    desc "Assign a project member to an entry"
    input do
      field :id, String
      field :data, Hash do
        field :attributes, Hash do
          field :assigned_to_id, Integer
        end
      end
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def assign
    id = params[:id]
    member_id = params.dig(:data, :attributes, :assigned_to_id)

    service.assign_member(id, member_id)
  end

  expose on_http(:patch, "/:id/unassign") do
    desc "Unassign a project member to an entry"
    input do
      field :id, String
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def unassign
    id = params[:id]

    service.unassign_member(id)
  end

  expose on_http(:get, "/:id/select") do
    desc "Select workflow event for an entry"
    input do
      field :id, String
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def select
    entry_id = params[:id]

    service.select(entry_id)
  end

  expose on_http(:post, "/:id/activity") do
    desc "Record activity for time tracking (fire-and-forget)"
    input do
      field :id, String
    end

    output do
      field :data, Hash do
        field :attributes, Hash do
          field :accepted, TrueClass
        end
      end
    end
  end
  def activity
    service.notify_activity(params[:id])
  end

  expose on_http(:post, "/:id/submit") do
    desc "Submit workflow event for an entry"
    input do
      field :id, String
      field? :data, Hash do
        field? :attributes, Hash
      end
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end

  def submit
    entry_id = params[:id]
    opts = params.dig(:data, :attributes) || {}

    service.submit(entry_id, **opts)
  end

  expose on_http(:post, "/:id/error") do
    desc "Trigger error event for an entry"
    input do
      field :id, String
      field :data, Hash do
        field :attributes, Hash do
          field :message, String
        end
      end
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def error
    entry_id = params[:id]
    opts = params.dig(:data, :attributes) || {}

    service.error(entry_id, **opts)
  end

  expose on_http(:post, "/:id/reopen") do
    desc "Reopen a completed entry to a specific workflow stage"
    input do
      field :id, String
      field :data, Hash do
        field :attributes, Hash do
          field :target_step, String
        end
      end
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def reopen
    entry_id = params[:id]
    opts = params.dig(:data, :attributes) || {}

    service.reopen(entry_id, **opts)
  end

  expose on_http(:get, "/:id/reopen_targets") do
    desc "List the workflow steps a completed entry can be reopened to"
    input do
      field :id, String
    end

    output do
      field :data, Array, of: String
    end
  end
  def reopen_targets
    { data: service.reopen_targets(params[:id]) }
  end

  expose on_http(:post, "/:id/workflow_callback") do
    desc "Callback from an external service. The external app sends back\n" \
         "annotation updates and notes, then IDAH advances the entry\n" \
         "workflow via the workflow's resolve_external event."
    input do
      field :id, String
      field :data, Hash do
        field :attributes, Hash do
          field? :token, String
          field? :annotations, Array
          field? :notes, Array
        end
      end
    end

    output Verse::JsonApi::Util.jsonapi_record(Entry::Record)
  end
  def workflow_callback
    auth_context.mark_as_checked!
    entry_id = params[:id]
    attrs    = params.dig(:data, :attributes) || {}

    service.workflow_callback(entry_id, attrs)
  end

  expose on_resource_event(Resource::Media::Jobs, "completed")
  def on_job_completed
    job_id = message.content[:resource_id]

    service.complete_entry_processing(job_id)
  end

  expose on_resource_event(Resource::Media::Jobs, "errored")
  def on_job_errored
    job_id = message.content[:resource_id]

    service.mark_entries_status_as(job_id, "errored")
  end

  expose on_resource_event(Resource::Dataset::ProjectMembers, "updated")
  def on_project_member_disabled
    account_id = message.content.dig(:metadata, :project_member_account_id)
    project_id = message.content.dig(:metadata, :project_id)

    # Only unassign entries if the project member is being disabled
    return if message.content.dig(:args, 0, :disabled_at).nil?

    service.unassign_account_entries(account_id, project_id)
  end

  expose on_resource_event(Resource::Dataset::Datasets, "duplicated")
  def on_dataset_duplicated
    dataset_id = params[:resource_id]
    arg = params[:args].first
    duping_dataset_id = arg[:duping_dataset_id]
    entry_ids = arg[:entry_ids]
    with_annotations = arg[:with_annotations]

    service.duplicate_entries(dataset_id, duping_dataset_id:, entry_ids:, with_annotations:)
  end
end

# frozen_string_literal: true

class DatasetsExpo < BaseExpo
  http_path "/datasets"

  use_service Dataset::Service

  desc <<~MD
    Datasets contain collections of entries (data items) for annotation within a project.
  MD

  expose on_http(:get, "/delivery_breakdown") do
    desc "Dataset delivery counts for the viewer's local reporting date"
    input do
      field :filter, Schemas::ProjectDatasetFilter
      field :day, String
    end
    output do
      field :meta, Hash
    end
  end
  def delivery_breakdown
    breakdown = service.delivery_breakdown(params[:filter], day: params[:day])
    server.content_type "application/vnd.api+json"
    server.halt 200, JSON.generate(meta: breakdown)
  end

  json_api Dataset::Record do
    allowed_included "entries", "project", "label_config_version"

    index do
      allowed_filters :name__match,
                      :status__in,
                      :progress__gte,
                      :progress__lte,
                      :project_id__eq,
                      :modality__in,
                      :created_at__gte,
                      :created_at__lte,
                      :updated_at__gte,
                      :updated_at__lte,
                      :delivery_date__gte,
                      :delivery_date__lte,
                      :category_counts
      blacklist_filters :labeling_configuration,
                        :base_version_id,
                        :label_config_template_id,
                        :source_dataset_id,
                        :label_config_version_number,
                        :label_config_version_owner,
                        :label_config_schema_errors,
                        :label_config_newer_version_available,
                        :label_config_valid_count,
                        :label_config_invalid_count,
                        :label_config_unchecked_count
    end

    show
    create do
      authorized_relationships project: [:link]
    end
    update
    delete
  end

  # TODO: TBC; in this case, dataset is duplicating by selecting entry ids
  expose on_http(:post, "/:id/duplicate") do
    desc "Duplicate a dataset and its entries/medias"
    input do
      field :id, String
      field? :dataset_name, [String, NilClass], default: nil
      field? :entry_ids, Array, of: String
      field? :with_labels, TrueClass, default: false
      field? :with_annotations, TrueClass, default: false
    end
  end
  def duplicate
    service.duplicate(
      params[:id],
      dataset_name: params[:dataset_name],
      entry_ids: params[:entry_ids],
      with_labels: params[:with_labels],
      with_annotations: params[:with_annotations]
    )
  end

  # Feedback Configuration Management
  expose on_http(:patch, "/:id/feedback_configuration") do
    desc "Update the feedback configuration for a dataset (add/update/delete items)"
    input do
      field :id, String
      field :feedback_configuration, Hash
    end
  end
  def update_feedback_configuration
    service.update_feedback_configuration(
      params[:id],
      params[:feedback_configuration]
    )
  end

  expose on_http(:get, "/:id/feedback_keys_in_use") do
    desc "Return which feedback keys are currently referenced by notes"
    input do
      field :id, String
    end
  end
  def feedback_keys_in_use
    service.feedback_keys_in_use(params[:id])
  end

  expose on_resource_event(Resource::Dataset::Datasets, "completed")
  def on_dataset_completed
    dataset_id = message.content[:resource_id]

    service.notify_dataset_completed(dataset_id)
  end
end

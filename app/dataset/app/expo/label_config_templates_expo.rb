# frozen_string_literal: true

class LabelConfigTemplatesExpo < BaseExpo
  http_path "/label_config_templates"

  use_service LabelConfigTemplate::Service

  desc <<~MD
    Reusable labeling configuration templates, scoped to an organization,
    that project owners can apply when configuring datasets.
  MD

  json_api LabelConfigTemplate::Record do
    allowed_included "versions"

    show
    index do
      allowed_filters :organization_id,
                      :organization_id__in,
                      :modality,
                      :modality__in,
                      :name__match,
                      :archived
      blacklist_filters :labeling_configuration,
                        :latest_version,
                        :latest_version_id,
                        :label_config_schema_errors,
                        :base_version_id,
                        :source_dataset_id
    end
    create
    update
    delete
  end

  expose on_http(:post, "/:id/unarchive") do
    desc "Unarchive a template"
    input do
      field :id, Integer
    end
  end
  def unarchive
    service.unarchive(params[:id])
  end
end

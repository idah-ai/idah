# frozen_string_literal: true

class LabelConfigVersionsExpo < BaseExpo
  http_path "/label_config_versions"

  use_service LabelConfigVersion::Service

  desc <<~MD
    Immutable label configuration versions. A version belongs to a shared
    template or to one dataset. A save creates the owner's next version; an
    apply moves datasets onto a template's latest version.
  MD

  json_api LabelConfigVersion::Record do
    show
    index do
      blacklist_filters :labeling_configuration, :base_version_id
    end
    create
  end

  expose on_http(:post, "/:id/apply") do
    desc "Move datasets onto a template's latest version"
    input do
      field :id, String
      field :datasets, Array do
        field :id, String
        field? :expected_version_id, [String, NilClass]
      end
    end
  end
  def apply
    service.apply(params[:id], params[:datasets])
  end
end

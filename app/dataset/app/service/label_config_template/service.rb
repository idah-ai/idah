# frozen_string_literal: true

module LabelConfigTemplate
  class Service < Verse::Service::Base
    use templates: LabelConfigTemplate::Repository,
        label_config_versions: LabelConfigVersion::Service
    use_system system_project_members: ProjectMember::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      templates.index(
        filter,
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )
    end

    def show(id, included: [])
      templates.find!(id, included: included)
    end

    def create(record)
      organization_id = record.attributes[:organization_id]

      authorize_creation(organization_id)

      account_id = auth_context.metadata[:id]
      attributes = record.attributes
      attributes[:created_by_id] = account_id
      attributes[:updated_by_id] = account_id

      # The config is not a column: it is written as the template's version 1.
      config = attributes[:labeling_configuration] || {}

      templates.transaction do
        id = templates.create(attributes)
        label_config_versions.create_template_version(id, config)
        templates.find!(id)
      end
    end

    def update(record)
      attributes = record.attributes
      attributes[:updated_by_id] = auth_context.metadata[:id]

      templates.transaction do
        # A config update writes the template's next version when it differs
        # from the latest one. The repository drops the attribute below.
        if attributes.key?(:labeling_configuration)
          label_config_versions.write_template_version(record.id, attributes[:labeling_configuration])
        end

        templates.update!(record.id, attributes)
        templates.find!(record.id)
      end
    end

    def delete(id)
      templates.delete!(id)
    end

    private

    def authorize_creation(organization_id)
      auth_context.can!(:create, templates.class.resource) do |scope|
        scope.all? { true }

        # org_owner can create within their own organizations, or in an
        # organization where they own a project.
        scope.as_org_owner? do
          if auth_context.custom_scopes[:org]&.include?(organization_id.to_s) ||
             project_owner_in_organization?(organization_id)
            true
          else
            raise Verse::Error::Unauthorized, "You do not have permission to create this template"
          end
        end

        # project_owner can create within organizations they own a project in.
        scope.as_user? do
          unless project_owner_in_organization?(organization_id)
            raise Verse::Error::Unauthorized, "You do not have permission to create this template"
          end

          true
        end

        scope.else? do
          raise Verse::Error::Unauthorized, "You do not have permission to create this template"
        end
      end
    end

    def project_owner_in_organization?(organization_id)
      members = system_project_members.index(
        {
          account_id: auth_context.metadata[:id],
          role: "project_owner",
          enabled: "true",
          organization_id__in: [organization_id]
        },
        items_per_page: 1
      )

      members.any?
    end
  end
end

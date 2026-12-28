# frozen_string_literal: true

module LabelConfigTemplate
  class Service < Verse::Service::Base
    use templates: LabelConfigTemplate::Repository,
        datasets: Dataset::Repository,
        projects: Project::Repository,
        label_config_versions: LabelConfigVersion::Service
    use_system system_project_members: ProjectMember::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      # Archived templates are hidden unless explicitly asked for.
      filter = filter.dup
      filter[:archived] = false unless filter.key?(:archived) || filter.key?("archived")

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

    # Create a shared template: either from a config (row + version 1 in one
    # transaction), or Save as template (`source_dataset_id` + `base_version_id`:
    # version 1 copies the dataset's current config and the dataset moves onto
    # it). Save as template takes its organization and modality from the dataset,
    # never the client.
    def create(record)
      if record.attributes[:source_dataset_id]
        create_from_dataset(record)
      else
        create_from_config(record)
      end
    end

    # A template update is a rename: configs change through versions, so a
    # `labeling_configuration` in an update is rejected.
    def update(record)
      attributes = record.attributes

      if attributes.key?(:labeling_configuration)
        raise Verse::Error::ValidationFailed,
              "configs change through versions; save the template to create a new version"
      end

      attributes[:updated_by_id] = auth_context.metadata[:id]

      templates.transaction do
        templates.update!(record.id, attributes)
        templates.find!(record.id)
      end
    end

    # Delete becomes archive: the template is hidden and can't be applied or
    # used to create a dataset, but keeps its versions and its datasets.
    def delete(id)
      templates.transaction do
        templates.update!(id, { archived_at: Time.now })
        templates.find!(id)
      end
    end

    def unarchive(id)
      templates.transaction do
        templates.update!(id, { archived_at: nil })
        templates.find!(id)
      end
    end

    private

    def create_from_config(record)
      organization_id = record.attributes[:organization_id]

      authorize_creation(organization_id)

      account_id = auth_context.metadata[:id]
      attributes = record.attributes
      attributes[:created_by_id] = account_id
      attributes[:updated_by_id] = account_id

      # The config is not a column: it is written as the template's version 1.
      config = attributes[:labeling_configuration] || {}
      label_config_versions.validate_config!(config)

      templates.transaction do
        id = templates.create(attributes)
        label_config_versions.create_template_version(id, config)
        templates.find!(id)
      end
    end

    def create_from_dataset(record)
      attributes = record.attributes
      source_dataset_id = attributes[:source_dataset_id]
      base_version_id = attributes[:base_version_id]

      raise Verse::Error::ValidationFailed, "base_version_id is required" if base_version_id.nil?

      datasets.transaction do
        dataset = datasets.lock!(source_dataset_id)
        if base_version_id != dataset.label_config_version_id
          raise Verse::Error::ValidationFailed, "the version moved since it was loaded"
        end

        organization_id = projects.find!(dataset.project_id).organization_id
        authorize_creation(organization_id)

        config = dataset.labeling_configuration || {}
        label_config_versions.validate_config!(config)

        account_id = auth_context.metadata[:id]
        id = templates.create(
          organization_id: organization_id,
          name: attributes[:name],
          modality: dataset.modality,
          created_by_id: account_id,
          updated_by_id: account_id
        )
        version_id = label_config_versions.create_template_version(id, config)
        label_config_versions.move_dataset(source_dataset_id, version_id, via: "save")

        templates.find!(id)
      end
    end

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

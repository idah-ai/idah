# frozen_string_literal: true

module LabelConfigTemplate
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::LabelConfigTemplates

    field :id, type: Integer, primary: true

    field :organization_id, type: Integer, readonly: true

    field :name, type: String
    field :labeling_configuration, type: Hash
    field :modality, type: String

    # Input-only fields: the API accepts them, the repository drops them before
    # an insert or update, and they read as null in responses. Later steps
    # consume them (Save as template copies a dataset's config; a save carries
    # the base version it is based on).
    field :base_version_id, type: [String, NilClass]
    field :source_dataset_id, type: [String, NilClass]

    # The template's highest version number, computed from `label_config_versions`
    # (nil when the template has no version yet), and that version's id.
    field :latest_version, type: [Integer, NilClass], readonly: true
    field :latest_version_id, type: [String, NilClass], readonly: true

    # The schema errors of the latest version's config (empty when it passes).
    field :label_config_schema_errors, type: Array, readonly: true do
      LabelConfigVersion::SchemaCache.errors(latest_version_id, labeling_configuration || {})
    end

    field :created_by_id, type: Integer, readonly: true
    field :updated_by_id, type: Integer, readonly: true
    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true

    field :archived_at, type: [Time, NilClass], readonly: true

    has_many :versions, repository: "LabelConfigVersion::Repository", foreign_key: :template_id

    def archived?
      !archived_at.nil?
    end
  end

  class Repository < Verse::Sequel::Repository
    self.table = "label_config_templates"
    self.resource = Resource::Dataset::LabelConfigTemplates

    # Attributes that are not columns of `label_config_templates`: the computed
    # config, version number/id and schema errors, and the input-only fields the
    # API accepts.
    NON_COLUMN_ATTRIBUTES = %i[
      labeling_configuration
      latest_version
      latest_version_id
      label_config_schema_errors
      base_version_id
      source_dataset_id
    ].freeze

    encoder :labeling_configuration, Verse::Sequel::JsonEncoder

    # Archived templates are hidden by default; `archived: true` lists them.
    custom_filter :archived do |collection, value|
      if value.to_s.downcase == "true"
        collection.where(Sequel.~(archived_at: nil))
      else
        collection.where(archived_at: nil)
      end
    end

    # Every read carries the config computed from the template's highest
    # version, plus that version's number. There is no view; the subqueries are
    # added here so every read path gets them. `update`, `delete` and `insert`
    # ignore the added select.
    def table
      super.select_all(:label_config_templates).select_append(
        Sequel.lit(
          "(SELECT MAX(v.version) FROM label_config_versions v " \
          "WHERE v.template_id = label_config_templates.id)"
        ).as(:latest_version),
        Sequel.lit(
          "(SELECT v.id FROM label_config_versions v " \
          "WHERE v.template_id = label_config_templates.id " \
          "ORDER BY v.version DESC LIMIT 1)"
        ).as(:latest_version_id),
        Sequel.lit(
          "(SELECT v.labeling_configuration FROM label_config_versions v " \
          "WHERE v.template_id = label_config_templates.id " \
          "ORDER BY v.version DESC LIMIT 1)"
        ).as(:labeling_configuration)
      )
    end

    # Locks the template row for update within the current transaction, then
    # returns the hydrated record. Used to serialize version numbering.
    def lock!(id, scope: scoped(:update))
      with_db_mode :rw do
        row = scope.where(self.class.primary_key => id).for_update.first

        raise Verse::Error::NotFound, "Template not found" unless row

        self.class.model_class.new(decode(row))
      end
    end

    # Locks the template row FOR SHARE within the current transaction, then
    # returns the hydrated record. Used before a dataset is pointed at the
    # template, so a template save or archive can't land between the checks and
    # the move.
    def lock_for_share!(id, scope: scoped(:read))
      with_db_mode :rw do
        row = scope.where(self.class.primary_key => id).for_share.first

        raise Verse::Error::NotFound, "Template not found" unless row

        self.class.model_class.new(decode(row))
      end
    end

    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }

        scope.as_org_owner? do
          table.where(org_projects_condition | project_owner_organizations_condition)
        end

        scope.as_user? { table.where(project_owner_organizations_condition) }
      end
    end

    # Templates are visible to project_owners through any project they own,
    # scoped to that project's organization. project_owners can read, create,
    # update and delete templates within those organizations.

    def org_projects_condition
      org_ids = auth_context.custom_scopes[:org]
      return Sequel.lit("false") unless org_ids&.any?

      Sequel[:organization_id] =~ org_ids
    end

    query
    def project_owner_organizations_condition
      account_id = auth_context.metadata[:id]
      scoped_fragment = <<-SQL
        EXISTS (
          SELECT 1
          FROM project_members pm
          JOIN projects p ON p.id = pm.project_id
          WHERE pm.account_id = :account_id
            AND pm.disabled_at IS NULL
            AND pm.role IN :roles
            AND p.organization_id = label_config_templates.organization_id
        )
      SQL

      Sequel.lit(
        scoped_fragment,
        account_id:,
        roles: %w[project_owner]
      )
    end

    protected

    def create_impl(attributes)
      super(drop_non_column_attributes(attributes))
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

# frozen_string_literal: true

# A label configuration version. Each version has exactly one owner: a shared
# template or one dataset. Versions are immutable; a save creates the owner's
# next number. The config lives only here, and the dataset and template
# repositories compute their `labeling_configuration` attribute from it.
module LabelConfigVersion
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::LabelConfigVersions

    field :id, type: String, primary: true
    # A plain Integer, not `[Integer, NilClass]`: Verse's `has_many` converts the
    # owner's primary key through the foreign key's type, and a union type has no
    # converter ("unsupported field type"). A null still reads as null.
    field :template_id, type: Integer
    field :dataset_id, type: [String, NilClass]
    field :version, type: Integer, readonly: true
    field :labeling_configuration, type: Hash
    field :created_by_id, type: [Integer, NilClass], readonly: true
    field :created_at, type: Time, readonly: true

    # Input-only: the version the save is based on (optimistic save). The
    # repository drops it before an insert; it reads as null in responses.
    field :base_version_id, type: [String, NilClass]
  end

  class Repository < Verse::Sequel::Repository
    include ActorEventMetadata

    self.table = "label_config_versions"
    self.resource = Resource::Dataset::LabelConfigVersions

    # Attributes that are not columns of `label_config_versions`.
    NON_COLUMN_ATTRIBUTES = %i[base_version_id].freeze

    encoder :labeling_configuration, Verse::Sequel::JsonEncoder

    # Every version an actor creates publishes `dataset:label_config_versions:created`
    # (the base `create` is already an event method). The metadata names the owner
    # and the version number. A write with no actor (the backfill, a rake task, the
    # system context) publishes nothing: it is wrapped in `no_event`.
    def create(attributes)
      return no_event { super } unless auth_context.metadata[:id]

      with_metadata do
        add_metadata(**created_metadata(attributes))
        super
      end
    end

    # Publishes `dataset:label_config_versions:applied` for a dataset that now
    # points at `version_id` (the event's resource id, key 0). The caller passes
    # how the pointer moved (`via`) and the dataset's previous version (null for a
    # new dataset); the rest of the metadata is read here. A write with no actor
    # publishes nothing.
    event(name: "applied")
    def applied(version_id, dataset_id:, via:, previous_version_id: nil, previous_version: nil)
      return false unless auth_context.metadata[:id]

      add_metadata(**applied_metadata(version_id, dataset_id, via, previous_version_id, previous_version))
      true
    end

    # Versions are scoped per owner: template-owned versions follow the
    # template's permissions, dataset-owned versions follow the dataset's read
    # and update permissions (including the `project_*_org` API-key scopes the
    # dataset repository handles). Read also allows any version a dataset the
    # caller can read points at, so an annotator or reviewer can read the
    # template version their dataset uses. `create` is authorized by the service
    # against the concrete owner, so its scope only needs to pass.
    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }
        scope.as_org_owner? { action == :create ? table : owner_scope }
        scope.as_user? { action == :create ? table : owner_scope }
      end
    end

    # The next version number for an owner. Callers hold a lock on the owner row
    # so two writers can't compute the same number.
    def next_version(dataset_id: nil, template_id: nil)
      scope = table
      scope = scope.where(dataset_id: dataset_id) if dataset_id
      scope = scope.where(template_id: template_id) if template_id
      (scope.max(:version) || 0) + 1
    end

    # The template's latest version record, or nil when it has none.
    def latest_for_template(template_id)
      row = table.where(template_id: template_id).order(Sequel.desc(:version)).first
      return nil unless row

      self.class.model_class.new(decode(row))
    end

    protected

    def create_impl(attributes)
      super(drop_non_column_attributes(attributes))
    end

    private

    # The metadata for a `created` event: the owner (a dataset's project and
    # organization, or a template's id, name and organization) and the version
    # number.
    def created_metadata(attributes)
      if attributes[:dataset_id]
        row = client do |db|
          db[:datasets]
            .join(:projects, id: Sequel[:datasets][:project_id])
            .where(Sequel[:datasets][:id] => attributes[:dataset_id])
            .select(Sequel[:datasets][:project_id], Sequel[:projects][:organization_id])
            .first
        end
        {
          organization_id: row[:organization_id],
          project_id: row[:project_id],
          dataset_id: attributes[:dataset_id],
          version: attributes[:version]
        }
      else
        row = client do |db|
          db[:label_config_templates]
            .where(id: attributes[:template_id])
            .select(:organization_id, :name)
            .first
        end
        {
          organization_id: row[:organization_id],
          template_id: attributes[:template_id],
          template_name: row[:name],
          version: attributes[:version]
        }
      end
    end

    # The metadata for an `applied` event: the version being applied (its number
    # and, for a template-owned version, the template's id and name), the
    # dataset's project and organization, and the previous version.
    def applied_metadata(version_id, dataset_id, via, previous_version_id, previous_version)
      row = client do |db|
        db[:label_config_versions]
          .join(:datasets, Sequel[:datasets][:id] => dataset_id)
          .join(:projects, Sequel[:projects][:id] => Sequel[:datasets][:project_id])
          .left_join(
            :label_config_templates,
            Sequel[:label_config_templates][:id] => Sequel[:label_config_versions][:template_id]
          )
          .where(Sequel[:label_config_versions][:id] => version_id)
          .select(
            Sequel[:label_config_versions][:version],
            Sequel[:label_config_versions][:template_id],
            Sequel[:label_config_templates][:name].as(:template_name),
            Sequel[:datasets][:project_id],
            Sequel[:projects][:organization_id]
          ).first
      end

      {
        organization_id: row[:organization_id],
        project_id: row[:project_id],
        dataset_id: dataset_id,
        version: row[:version],
        template_id: row[:template_id],
        template_name: row[:template_name],
        previous_version_id: previous_version_id,
        previous_version: previous_version,
        via: via
      }
    end

    def owner_scope
      table.where(
        Sequel.|(
          { template_id: readable_template_ids },
          { dataset_id: readable_dataset_ids },
          { id: pointed_at_version_ids }
        )
      )
    end

    def readable_template_ids
      LabelConfigTemplate::Repository.new(auth_context)
                                     .scoped(:read)
                                     .select(Sequel[:label_config_templates][:id])
    end

    def readable_dataset_ids
      Dataset::Repository.new(auth_context)
                         .scoped(:read)
                         .select(Sequel[:datasets][:id])
    end

    # The versions a readable dataset points at (template-owned included).
    def pointed_at_version_ids
      Dataset::Repository.new(auth_context)
                         .scoped(:read)
                         .select(Sequel[:datasets][:label_config_version_id])
    end

    def drop_non_column_attributes(attributes)
      attributes.reject { |key, _| NON_COLUMN_ATTRIBUTES.include?(key.to_sym) }
    end
  end
end

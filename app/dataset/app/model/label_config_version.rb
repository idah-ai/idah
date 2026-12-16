# frozen_string_literal: true

# A label configuration version. Each version has exactly one owner: a shared
# template or one dataset. Versions are immutable; a save creates the owner's
# next number. The config lives only here, and the dataset and template
# repositories compute their `labeling_configuration` attribute from it.
module LabelConfigVersion
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::LabelConfigVersions

    field :id, type: String, primary: true
    field :template_id, type: [Integer, NilClass], readonly: true
    field :dataset_id, type: [String, NilClass], readonly: true
    field :version, type: Integer, readonly: true
    field :labeling_configuration, type: Hash, readonly: true
    field :created_by_id, type: [Integer, NilClass], readonly: true
    field :created_at, type: Time, readonly: true
  end

  class Repository < Verse::Sequel::Repository
    self.table = "label_config_versions"
    self.resource = Resource::Dataset::LabelConfigVersions

    encoder :labeling_configuration, Verse::Sequel::JsonEncoder

    # Internal repository: only the version service uses it, always with the
    # system context. Scoping per owner is a later step (the versions API).
    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }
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
  end
end

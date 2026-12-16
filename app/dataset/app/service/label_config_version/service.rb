# frozen_string_literal: true

# Internal writer for label configuration versions. It keeps the existing write
# paths working until the versions API lands: dataset create writes the
# dataset's own version 1, a dataset config update writes its next version and
# moves the dataset onto it, and a template create/update writes the template's
# versions. A version is written only when the config actually differs from the
# current one (the form re-sends the config on every edit, renames included).
# No schema validation yet.
module LabelConfigVersion
  class Service < Verse::Service::Base
    use_system versions: LabelConfigVersion::Repository,
               datasets: Dataset::Repository,
               templates: LabelConfigTemplate::Repository

    # Insert a dataset's version 1. The dataset row is inserted first: the
    # version -> dataset key is not deferred.
    def create_dataset_version(dataset_id, config, id: nil)
      attributes = { dataset_id: dataset_id, version: 1, labeling_configuration: config }
      attributes[:id] = id if id
      attributes[:created_by_id] = auth_context.metadata[:id]

      versions.no_event { versions.create(attributes) }
    end

    # Write the dataset's next version when the config differs from the current
    # one, and move the dataset onto it. Returns the new version id, or nil when
    # nothing changed.
    def write_dataset_version(dataset_id, config)
      dataset = datasets.lock!(dataset_id)
      return nil if dataset.labeling_configuration == normalize_config(config)

      version_id = versions.no_event do
        versions.create(
          dataset_id: dataset_id,
          version: versions.next_version(dataset_id: dataset_id),
          labeling_configuration: config,
          created_by_id: auth_context.metadata[:id]
        )
      end

      datasets.no_event { datasets.update!(dataset_id, { label_config_version_id: version_id }) }
      version_id
    end

    # Insert a template's version 1.
    def create_template_version(template_id, config, id: nil)
      attributes = { template_id: template_id, version: 1, labeling_configuration: config }
      attributes[:id] = id if id
      attributes[:created_by_id] = auth_context.metadata[:id]

      versions.no_event { versions.create(attributes) }
    end

    # Write the template's next version when the config differs from the latest
    # one. Returns the new version id, or nil when nothing changed.
    def write_template_version(template_id, config)
      template = templates.lock!(template_id)
      return nil if template.labeling_configuration == normalize_config(config)

      versions.no_event do
        versions.create(
          template_id: template_id,
          version: versions.next_version(template_id: template_id),
          labeling_configuration: config,
          created_by_id: auth_context.metadata[:id]
        )
      end
    end

    private

    # A stored config is read back with symbol keys (JsonEncoder#decode), while
    # the incoming config may carry string keys (a plain Hash from a caller) or
    # symbol keys (the API deserializer). Normalize before comparing so that
    # re-sending the same config writes no version.
    def normalize_config(config)
      Verse::Sequel::JsonEncoder.convert(config)
    end
  end
end

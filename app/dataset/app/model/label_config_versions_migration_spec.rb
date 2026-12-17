# frozen_string_literal: true

require "spec_helper"

# The backfill migration (20261215000001) renames `labeling_configuration` to
# `labeling_configuration_legacy` and moves the config into `label_config_versions`.
# Its `down` copies each dataset's current version config and each template's
# latest version config back into the legacy columns, renames the columns back
# and restores NOT NULL. This spec writes through the new paths, runs the `down`
# and checks the old columns hold the current configs.
RSpec.describe "label config versions backfill migration", database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Service.new(system) }

  let!(:project_id) do
    projects.create(name: "Migration", organization_id: 1, created_by_email: "system@example.com")
  end

  let(:migration) do
    Sequel.extension :migration
    path = File.expand_path("../../db/migrations/20261215000001_backfill_label_config_versions.rb", __dir__)
    Sequel::Migrator.allocate.send(:load_migration_file, path)
  end

  it "copies the current configs back into the legacy columns on down" do
    dataset_id = datasets.create(
      project_id: project_id,
      modality: "video",
      labels: [],
      workflow_configuration: {},
      labeling_configuration: { "tool" => { "values" => [{ "id" => "cat" }], "properties" => [] } }
    )
    # A later edit writes the dataset's next version and moves it onto it.
    versions.save_dataset_version(
      dataset_id,
      datasets.find!(dataset_id).label_config_version_id,
      { "tool" => { "values" => [{ "id" => "dog" }], "properties" => [] } }
    )

    template_id = templates.create(
      organization_id: 1,
      name: "Template",
      modality: "idah-video",
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    )
    base = versions.create_template_version(template_id, { "tool" => { "values" => [], "properties" => [] } })
    versions.save_template_version(
      template_id, base, { "tool" => { "values" => [{ "id" => "polygon" }], "properties" => [] } }
    )

    datasets.client do |db|
      # The spec's writes left AFTER-trigger events pending on `datasets`; a
      # standalone migration run has none. Flush them so the migration's
      # `ALTER TABLE datasets` can run.
      db.execute("SET CONSTRAINTS ALL IMMEDIATE")
      migration.apply(db, :down)

      # The old columns are back and hold the current configs.
      expect(db[:datasets].where(id: dataset_id).get(:labeling_configuration))
        .to eq("tool" => { "values" => [{ "id" => "dog" }], "properties" => [] })
      expect(db[:label_config_templates].where(id: template_id).get(:labeling_configuration))
        .to eq("tool" => { "values" => [{ "id" => "polygon" }], "properties" => [] })

      dataset_columns = db.schema(:datasets).map(&:first)
      expect(dataset_columns).to include(:labeling_configuration)
      expect(dataset_columns).not_to include(:labeling_configuration_legacy)
      expect(db.schema(:label_config_templates).map(&:first)).to include(:labeling_configuration)
    end
  end
end

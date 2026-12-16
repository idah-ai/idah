# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfigVersion::Service, database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }

  subject { described_class.new(system) }

  let!(:project_id) do
    projects.create(name: "Versions", organization_id: 1, created_by_email: "system@example.com")
  end

  # Created through the repository, so it already has its own version 1 (`{}`).
  let(:dataset_id) do
    datasets.create(
      project_id: project_id,
      modality: "video",
      labels: [],
      workflow_configuration: {},
      labeling_configuration: {}
    )
  end

  # A dataset row with no version yet, as `Dataset::Service#create` inserts it
  # before calling `create_dataset_version`. The dataset -> version key is
  # deferred, so the row can point at a version that is written next.
  let(:version_id) { UUIDv7.generate }
  let(:versionless_dataset_id) do
    datasets.create(
      project_id: project_id,
      modality: "video",
      labels: [],
      workflow_configuration: {},
      labeling_configuration: {},
      label_config_version_id: version_id
    )
  end

  # Created through the repository, so it has no version yet.
  let(:template_id) do
    templates.create(
      organization_id: 1,
      name: "Template",
      modality: "idah-video",
      labeling_configuration: { "tools" => ["bbox"] },
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
  end

  describe "#create_dataset_version" do
    it "writes the dataset's version 1" do
      id = subject.create_dataset_version(
        versionless_dataset_id, { "tool" => { "values" => [{ "id" => "cat" }] } }, id: version_id
      )

      record = versions.find!(id)
      expect(record.dataset_id).to eq(versionless_dataset_id)
      expect(record.template_id).to be_nil
      expect(record.version).to eq(1)
      expect(record.labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
      expect(datasets.find!(versionless_dataset_id).labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
    end
  end

  describe "#write_dataset_version" do
    it "writes the next version and moves the dataset onto it when the config differs" do
      new_id = subject.write_dataset_version(dataset_id, { "tool" => { "values" => [{ "id" => "cat" }] } })

      expect(new_id).not_to be_nil
      expect(versions.find!(new_id).version).to eq(2)
      expect(datasets.find!(dataset_id).label_config_version_id).to eq(new_id)
    end

    it "writes nothing when the config is unchanged" do
      expect(subject.write_dataset_version(dataset_id, {})).to be_nil
      expect(versions.index({ dataset_id: dataset_id }).count).to eq(1)
    end
  end

  describe "#create_template_version" do
    it "writes the template's version 1" do
      id = subject.create_template_version(template_id, { "tools" => ["polygon"] })

      record = versions.find!(id)
      expect(record.template_id).to eq(template_id)
      expect(record.dataset_id).to be_nil
      expect(record.version).to eq(1)
      expect(record.labeling_configuration).to eq(tools: ["polygon"])
    end
  end

  describe "#write_template_version" do
    it "writes the next version when the config differs" do
      subject.create_template_version(template_id, { "tools" => ["bbox"] })

      id = subject.write_template_version(template_id, { "tools" => ["polygon"] })

      expect(versions.find!(id).version).to eq(2)
    end

    it "writes nothing when the config is unchanged" do
      subject.create_template_version(template_id, { "tools" => ["bbox"] })

      expect(subject.write_template_version(template_id, { "tools" => ["bbox"] })).to be_nil
      expect(versions.index({ template_id: template_id }).count).to eq(1)
    end
  end
end

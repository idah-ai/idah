# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfigVersion::Service, database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }

  subject { described_class.new(system) }

  # The message `validate_config!` raises for a config that fails the schema: the
  # schema errors are appended so the caller can see why.
  let(:invalid_config_message) do
    "fix the config first: tool.values: must be an array; tool.properties: is required"
  end

  # A config that passes the schema (each tool needs `values` and `properties`).
  def config(categories: [], tool: "tool")
    { tool => { "values" => categories, "properties" => [] } }
  end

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
      modality: "video",
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
  end

  def current_version_id(dataset_id)
    datasets.find!(dataset_id).label_config_version_id
  end

  def jobs_count
    datasets.client { |db| db[:jobs].count }
  end

  describe "#create_dataset_version" do
    it "writes the dataset's version 1" do
      id = subject.create_dataset_version(
        versionless_dataset_id, config(categories: [{ "id" => "cat" }]), id: version_id
      )

      record = versions.find!(id)
      expect(record.dataset_id).to eq(versionless_dataset_id)
      expect(record.template_id).to be_nil
      expect(record.version).to eq(1)
      expect(record.labeling_configuration).to eq(tool: { values: [{ id: "cat" }], properties: [] })
      expect(datasets.find!(versionless_dataset_id).labeling_configuration)
        .to eq(tool: { values: [{ id: "cat" }], properties: [] })
    end
  end

  describe "#create_template_version" do
    it "writes the template's version 1" do
      id = subject.create_template_version(template_id, config(tool: "idah-video:bbox"))

      record = versions.find!(id)
      expect(record.template_id).to eq(template_id)
      expect(record.dataset_id).to be_nil
      expect(record.version).to eq(1)
      expect(record.labeling_configuration).to eq("idah-video:bbox": { values: [], properties: [] })
    end
  end

  describe "#save_dataset_version" do
    it "writes the dataset's next version and moves it onto it" do
      base = current_version_id(dataset_id)
      version = subject.save_dataset_version(dataset_id, base, config(categories: [{ "id" => "cat" }]))

      expect(version.version).to eq(2)
      expect(datasets.find!(dataset_id).label_config_version_id).to eq(version.id)
    end

    it "rejects a stale base" do
      expect do
        subject.save_dataset_version(dataset_id, "stale", config)
      end.to raise_error(Verse::Error::ValidationFailed, /moved/)
    end

    it "rejects a config that fails the schema" do
      base = current_version_id(dataset_id)
      expect do
        subject.save_dataset_version(dataset_id, base, { "tool" => { "values" => "nope" } })
      end.to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end

    it "returns the current version, writes no version and starts no sweep when the config is identical" do
      base = current_version_id(dataset_id)
      current = versions.find!(base)

      result = nil
      expect {
        result = subject.save_dataset_version(dataset_id, base, current.labeling_configuration)
      }.not_to(change { jobs_count })

      expect(result.id).to eq(base)
      expect(versions.index({ dataset_id: dataset_id }).size).to eq(1)
    end
  end

  describe "#save_template_version" do
    it "writes the template's next version" do
      base = subject.create_template_version(template_id, config)
      version = subject.save_template_version(template_id, base, config(categories: [{ "id" => "cat" }]))

      expect(version.version).to eq(2)
      expect(templates.find!(template_id).latest_version).to eq(2)
    end

    it "rejects a stale base" do
      subject.create_template_version(template_id, config)

      expect do
        subject.save_template_version(template_id, "stale", config)
      end.to raise_error(Verse::Error::ValidationFailed, /moved/)
    end

    it "rejects a config that fails the schema" do
      base = subject.create_template_version(template_id, config)

      expect do
        subject.save_template_version(template_id, base, { "tool" => { "values" => "nope" } })
      end.to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end

    it "returns the latest version and writes no version when the config is identical" do
      base = subject.create_template_version(template_id, config)
      current = versions.find!(base)

      result = subject.save_template_version(template_id, base, current.labeling_configuration)

      expect(result.id).to eq(base)
      expect(versions.index({ template_id: template_id }).size).to eq(1)
    end
  end

  describe "#create" do
    it "requires exactly one owner" do
      record = deserialize(
        data: {
          type: Resource::Dataset::LabelConfigVersions,
          attributes: { base_version_id: "x", labeling_configuration: config }
        }
      )

      expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed, /exactly one/)
    end

    it "requires base_version_id" do
      record = deserialize(
        data: {
          type: Resource::Dataset::LabelConfigVersions,
          attributes: { dataset_id: dataset_id, labeling_configuration: config }
        }
      )

      expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed, /base_version_id/)
    end

    it "saves a dataset version" do
      record = deserialize(
        data: {
          type: Resource::Dataset::LabelConfigVersions,
          attributes: {
            dataset_id: dataset_id,
            base_version_id: current_version_id(dataset_id),
            labeling_configuration: config
          }
        }
      )

      version = subject.create(record)
      expect(version.dataset_id).to eq(dataset_id)
      expect(version.version).to eq(2)
    end

    it "saves a template version" do
      base = subject.create_template_version(template_id, config)
      record = deserialize(
        data: {
          type: Resource::Dataset::LabelConfigVersions,
          attributes: {
            template_id: template_id,
            base_version_id: base,
            labeling_configuration: config(categories: [{ "id" => "cat" }])
          }
        }
      )

      version = subject.create(record)
      expect(version.template_id).to eq(template_id)
      expect(version.version).to eq(2)
    end
  end

  describe "#apply" do
    let(:template_version_id) { subject.create_template_version(template_id, config) }

    let(:other_dataset_id) do
      datasets.create(
        project_id: project_id,
        modality: "video",
        labels: [],
        workflow_configuration: {},
        labeling_configuration: {}
      )
    end

    it "moves every target dataset onto the template's latest version" do
      first = dataset_id
      second = other_dataset_id

      subject.apply(template_version_id, [{ id: first }, { id: second }])

      expect(datasets.find!(first).label_config_version_id).to eq(template_version_id)
      expect(datasets.find!(second).label_config_version_id).to eq(template_version_id)
    end

    it "bumps the generation by one per move" do
      first = dataset_id
      before = datasets.find!(first).label_config_generation

      subject.apply(template_version_id, [{ id: first }])

      expect(datasets.find!(first).label_config_generation).to eq(before + 1)
    end

    it "rejects a version that is no longer the template's latest" do
      old = template_version_id
      subject.save_template_version(template_id, old, config(categories: [{ "id" => "cat" }]))

      expect do
        subject.apply(old, [{ id: dataset_id }])
      end.to raise_error(Verse::Error::ValidationFailed, /latest/)
    end

    it "rejects an archived template" do
      templates.update!(template_id, { archived_at: Time.now })

      expect do
        subject.apply(template_version_id, [{ id: dataset_id }])
      end.to raise_error(Verse::Error::ValidationFailed, /archived/)
    end

    it "rejects a modality mismatch" do
      image_template = templates.create(
        organization_id: 1,
        name: "Image",
        modality: "image",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      version = subject.create_template_version(image_template, config)

      expect do
        subject.apply(version, [{ id: dataset_id }])
      end.to raise_error(Verse::Error::ValidationFailed, /modality/)
    end

    it "rejects a dataset that moved since it was loaded, and moves nothing" do
      first = dataset_id
      second = other_dataset_id
      stale = current_version_id(first)

      # Move the first dataset so its expected version is stale.
      subject.save_dataset_version(first, stale, config(categories: [{ "id" => "cat" }]))

      expect do
        subject.apply(template_version_id, [{ id: first, expected_version_id: stale }, { id: second }])
      end.to raise_error(Verse::Error::ValidationFailed, /moved/)

      expect(datasets.find!(second).label_config_version_id).not_to eq(template_version_id)
    end

    it "rejects a dataset the caller cannot update" do
      expect do
        subject.apply(template_version_id, [{ id: UUIDv7.generate }])
      end.to raise_error(Verse::Error::NotFound)
    end
  end

  describe "#copy_rule" do
    it "points at the latest version of a non-archived template" do
      version = subject.create_template_version(template_id, config)
      datasets.find!(dataset_id)
      datasets.update!(dataset_id, { label_config_version_id: version })

      expect(subject.copy_rule(datasets.find!(dataset_id), target_modality: "video"))
        .to eq(point: version)
    end

    it "copies when the source is on its own config" do
      source = datasets.find!(dataset_id)

      expect(subject.copy_rule(source, target_modality: "video"))
        .to eq(copy: source.labeling_configuration)
    end

    it "copies when the source's template is archived" do
      version = subject.create_template_version(template_id, config)
      datasets.update!(dataset_id, { label_config_version_id: version })
      templates.update!(template_id, { archived_at: Time.now })

      source = datasets.find!(dataset_id)
      expect(subject.copy_rule(source, target_modality: "video"))
        .to eq(copy: source.labeling_configuration)
    end

    it "rejects a modality mismatch when pointing" do
      version = subject.create_template_version(template_id, config)
      datasets.update!(dataset_id, { label_config_version_id: version })

      expect do
        subject.copy_rule(datasets.find!(dataset_id), target_modality: "image")
      end.to raise_error(Verse::Error::ValidationFailed, /modality/)
    end
  end

  describe "#resolve_new_dataset_config" do
    it "points at the template's latest version" do
      version = subject.create_template_version(template_id, config)

      version_id, own = subject.resolve_new_dataset_config(
        template_id: template_id, config: nil, project_id: project_id, modality: "video"
      )

      expect(version_id).to eq(version)
      expect(own).to be_nil
    end

    it "returns the config for an own version" do
      version_id, own = subject.resolve_new_dataset_config(
        template_id: nil, config: config, project_id: project_id, modality: "video"
      )

      expect(version_id).to be_nil
      expect(own).to eq(config)
    end

    it "defaults to an empty config" do
      version_id, own = subject.resolve_new_dataset_config(
        template_id: nil, config: nil, project_id: project_id, modality: "video"
      )

      expect(version_id).to be_nil
      expect(own).to eq({})
    end

    it "rejects a template from another organization" do
      other = templates.create(
        organization_id: 2,
        name: "Other",
        modality: "video",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      subject.create_template_version(other, config)

      expect do
        subject.resolve_new_dataset_config(
          template_id: other, config: nil, project_id: project_id, modality: "video"
        )
      end.to raise_error(Verse::Error::ValidationFailed, /organization/)
    end
  end

  describe "#validate_config!" do
    it "accepts a config that passes the schema" do
      expect { subject.validate_config!(config) }.not_to raise_error
    end

    it "rejects a config that fails the schema" do
      expect { subject.validate_config!({ "tool" => { "values" => "nope" } }) }
        .to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end
  end

  describe "invalid backfilled configs" do
    let(:invalid_config) { { "tool" => { "values" => "nope" } } }

    # A dataset whose config fails the schema, as the backfill leaves it.
    let(:invalid_dataset_id) do
      datasets.create(
        project_id: project_id,
        modality: "video",
        labels: [],
        workflow_configuration: {},
        labeling_configuration: invalid_config
      )
    end

    # A template whose latest version holds an invalid config.
    let(:invalid_template_id) do
      id = templates.create(
        organization_id: 1,
        name: "Invalid",
        modality: "video",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      versions.create(template_id: id, version: 1, labeling_configuration: invalid_config)
      id
    end

    it "rejects the copy branch of the copy rule" do
      expect do
        subject.copy_rule(datasets.find!(invalid_dataset_id), target_modality: "video")
      end.to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end

    it "rejects an apply of an invalid template version" do
      version = versions.latest_for_template(invalid_template_id)

      expect do
        subject.apply(version.id, [{ id: dataset_id }])
      end.to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end

    it "rejects creating a dataset from an invalid template" do
      expect do
        subject.resolve_new_dataset_config(
          template_id: invalid_template_id, config: nil, project_id: project_id, modality: "video"
        )
      end.to raise_error(Verse::Error::ValidationFailed, invalid_config_message)
    end

    it "lets the holder's next Save pass" do
      base = current_version_id(invalid_dataset_id)
      version = subject.save_dataset_version(invalid_dataset_id, base, config)

      expect(version.version).to eq(2)
    end
  end

  describe "a template from another organization" do
    let(:other_template_id) do
      id = templates.create(
        organization_id: 2,
        name: "Other",
        modality: "video",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      subject.create_template_version(id, config)
      id
    end

    it "cannot be applied to a dataset in another organization" do
      version = versions.latest_for_template(other_template_id)

      expect do
        subject.apply(version.id, [{ id: dataset_id }])
      end.to raise_error(Verse::Error::ValidationFailed, /organization/)
    end

    it "cannot be used to create a dataset" do
      expect do
        subject.resolve_new_dataset_config(
          template_id: other_template_id, config: nil, project_id: project_id, modality: "video"
        )
      end.to raise_error(Verse::Error::ValidationFailed, /organization/)
    end
  end

  context "as a project owner", as: :project_owner do
    subject { described_class.new(current_auth_context) }

    let(:project_members) { ProjectMember::Repository.new(system) }

    before do
      project_members.create(
        project_id: project_id,
        account_id: current_auth_context.metadata[:id],
        role: "project_owner",
        name: "Owner",
        email: "owner@example.com",
        invited_by_id: 1
      )
    end

    it "can save a dataset version" do
      base = current_version_id(dataset_id)
      version = subject.save_dataset_version(dataset_id, base, config)

      expect(version.version).to eq(2)
    end

    it "can apply a template version" do
      version = subject.create_template_version(template_id, config)

      subject.apply(version, [{ id: dataset_id }])

      expect(datasets.find!(dataset_id).label_config_version_id).to eq(version)
    end
  end
end

# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfigTemplate::Service, database: true do
  let(:system_context) { Verse::Auth::Context[:system] }
  let(:project_repo) { Project::Repository.new(system_context) }
  let(:project_member_repo) { ProjectMember::Repository.new(system_context) }
  let(:template_repo) { LabelConfigTemplate::Repository.new(system_context) }

  # Projects: account 3 owns a project in org 1
  let!(:project_org1) do
    project_repo.create(name: "Project Org 1", created_by_email: "system@example.com", organization_id: 1)
  end
  let!(:project_org2) do
    project_repo.create(name: "Project Org 2", created_by_email: "system@example.com", organization_id: 2)
  end

  let!(:pm_project_owner_org1) do
    project_member_repo.create(
      project_id: project_org1,
      account_id: 3,
      role: "project_owner",
      name: "Project Owner User",
      email: "project_owner@example.com",
      invited_by_id: 1
    )
  end

  let!(:template_org1_id) do
    template_repo.create(
      organization_id: 1,
      name: "Org 1 Template",
      labeling_configuration: { "tools" => ["bbox"] },
      modality: "idah-video",
      created_by_id: 1,
      updated_by_id: 1
    )
  end

  let(:create_data) do
    {
      data: {
        type: Resource::Dataset::LabelConfigTemplates,
        attributes: {
          organization_id: 1,
          name: "New Template",
          labeling_configuration: { "tool" => { "values" => [], "properties" => [] } },
          modality: "idah-video"
        }
      }
    }
  end

  let(:update_data) do
    {
      data: {
        type: Resource::Dataset::LabelConfigTemplates,
        id: template_org1_id,
        attributes: {
          name: "Renamed Template"
        }
      }
    }
  end

  # Permission: Admin — full access
  context "As Admin", as: :admin do
    subject { described_class.new(current_auth_context) }

    it "can index" do
      result = subject.index
      expect(result.count).to eq(1)
      expect(result.first.name).to eq("Org 1 Template")
    end

    it "can show" do
      record = subject.show(template_org1_id)
      expect(record.id.to_s).to eq(template_org1_id.to_s)
    end

    it "can create" do
      record = subject.create(deserialize(create_data))

      expect(record.name).to eq("New Template")
      expect(record.organization_id).to eq(1)
      expect(record.created_by_id).to eq(1)
      expect(record.updated_by_id).to eq(1)
      expect(subject.auth_context.checked?).to be(true)
    end

    it "can create in any organization" do
      create_data[:data][:attributes][:organization_id] = 2
      record = subject.create(deserialize(create_data))

      expect(record.organization_id).to eq(2)
    end

    it "can update" do
      record = subject.update(deserialize(update_data))

      expect(record.name).to eq("Renamed Template")
      expect(record.updated_by_id).to eq(1)
    end

    it "archives the template" do
      subject.delete(template_org1_id)

      expect(template_repo.find!(template_org1_id).archived_at).not_to be_nil
    end
  end

  # Permission: Org Owner — scoped to owned organization (org 1)
  context "As Org Owner", as: :org_owner do
    subject { described_class.new(current_auth_context) }

    describe "within owned organization" do
      it "can index" do
        expect(subject.index.count).to eq(1)
      end

      it "can create" do
        record = subject.create(deserialize(create_data))

        expect(record.name).to eq("New Template")
        expect(record.organization_id).to eq(1)
        expect(record.created_by_id).to eq(2)
      end

      it "can update" do
        record = subject.update(deserialize(update_data))

        expect(record.name).to eq("Renamed Template")
        expect(record.updated_by_id).to eq(2)
      end

      it "archives the template" do
        subject.delete(template_org1_id)

        expect(template_repo.find!(template_org1_id).archived_at).not_to be_nil
      end
    end

    describe "outside owned organization" do
      let!(:template_org2_id) do
        template_repo.create(
          organization_id: 2,
          name: "Org 2 Template",
          labeling_configuration: {},
          modality: "idah-video",
          created_by_id: 1,
          updated_by_id: 1
        )
      end

      it "does not index templates from other organizations" do
        expect(subject.index.map(&:organization_id)).to all(eq(1))
      end

      it "cannot create" do
        create_data[:data][:attributes][:organization_id] = 2

        expect { subject.create(deserialize(create_data)) }.to raise_error(Verse::Error::Unauthorized)
      end

      it "cannot update" do
        update_data[:data][:id] = template_org2_id

        expect { subject.update(deserialize(update_data)) }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect { subject.delete(template_org2_id) }.to raise_error(Verse::Error::RecordNotFound)
        expect(template_repo.find!(template_org2_id)).not_to be_nil
      end
    end
  end

  # Permission: project_owner user — scoped via project ownership (org 1)
  context "As project_owner user", as: :project_owner do
    subject { described_class.new(current_auth_context) }

    describe "within an organization they own a project in" do
      it "can index" do
        expect(subject.index.count).to eq(1)
      end

      it "can create" do
        record = subject.create(deserialize(create_data))

        expect(record.name).to eq("New Template")
        expect(record.organization_id).to eq(1)
        expect(record.created_by_id).to eq(3)
      end

      it "can update" do
        record = subject.update(deserialize(update_data))

        expect(record.name).to eq("Renamed Template")
        expect(record.updated_by_id).to eq(3)
      end

      it "archives the template" do
        subject.delete(template_org1_id)

        expect(template_repo.find!(template_org1_id).archived_at).not_to be_nil
      end
    end

    describe "in an organization they do not own a project in" do
      it "cannot create" do
        create_data[:data][:attributes][:organization_id] = 2

        expect { subject.create(deserialize(create_data)) }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create this template"
        )
      end
    end
  end

  # Config versions: a template's config lives in `label_config_versions`.
  describe "config versions" do
    let(:system) { Verse::Auth::Context[:system] }
    let(:datasets) { Dataset::Repository.new(system) }
    let(:valid_config) { { "tool" => { "values" => [], "properties" => [] } } }

    let!(:dataset_id) do
      datasets.create(
        project_id: project_org1,
        modality: "idah-video",
        labels: [],
        workflow_configuration: {},
        labeling_configuration: valid_config
      )
    end

    context "As Admin", as: :admin do
      subject { described_class.new(current_auth_context) }

      it "writes the config as version 1 on create" do
        record = subject.create(deserialize(create_data))

        expect(record.latest_version).to eq(1)
        expect(record.labeling_configuration).to eq(tool: { values: [], properties: [] })
      end

      it "rejects a labeling_configuration in an update" do
        record = deserialize(
          data: {
            type: Resource::Dataset::LabelConfigTemplates,
            id: template_org1_id,
            attributes: { labeling_configuration: valid_config }
          }
        )

        expect { subject.update(record) }.to raise_error(Verse::Error::ValidationFailed, /versions/)
      end

      it "unarchives a template" do
        subject.delete(template_org1_id)
        expect(template_repo.find!(template_org1_id).archived_at).not_to be_nil

        subject.unarchive(template_org1_id)
        expect(template_repo.find!(template_org1_id).archived_at).to be_nil
      end

      it "saves a template from a dataset and moves the dataset onto it" do
        base = datasets.find!(dataset_id).label_config_version_id
        record = deserialize(
          data: {
            type: Resource::Dataset::LabelConfigTemplates,
            attributes: { name: "From dataset", source_dataset_id: dataset_id, base_version_id: base }
          }
        )

        template = subject.create(record)

        expect(template.organization_id).to eq(1)
        expect(template.modality).to eq("idah-video")
        expect(template.labeling_configuration).to eq(tool: { values: [], properties: [] })
        expect(datasets.find!(dataset_id).label_config_version_id).to eq(template.latest_version_id)
      end

      it "rejects Save as template from an invalid config" do
        versions_repo = LabelConfigVersion::Repository.new(system)
        invalid_id = versions_repo.create(
          dataset_id: dataset_id,
          version: versions_repo.next_version(dataset_id: dataset_id),
          labeling_configuration: { "tool" => { "values" => "nope" } }
        )
        datasets.update!(dataset_id, { label_config_version_id: invalid_id })

        record = deserialize(
          data: {
            type: Resource::Dataset::LabelConfigTemplates,
            attributes: { name: "From dataset", source_dataset_id: dataset_id, base_version_id: invalid_id }
          }
        )

        expect { subject.create(record) }.to raise_error(
          Verse::Error::ValidationFailed,
          "fix the config first: tool.values: must be an array; tool.properties: is required"
        )
      end

      it "rejects Save as template with a stale base" do
        record = deserialize(
          data: {
            type: Resource::Dataset::LabelConfigTemplates,
            attributes: { name: "From dataset", source_dataset_id: dataset_id, base_version_id: "stale" }
          }
        )

        expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed, /moved/)
      end

      it "rejects Save as template without base_version_id" do
        record = deserialize(
          data: {
            type: Resource::Dataset::LabelConfigTemplates,
            attributes: { name: "From dataset", source_dataset_id: dataset_id }
          }
        )

        expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed, /base_version_id/)
      end
    end
  end

  # Permission: non-owner user (annotator) — no access
  context "As non-owner user", as: :annotator do
    subject { described_class.new(current_auth_context) }

    it "cannot index" do
      expect(subject.index.count).to eq(0)
    end

    it "cannot create" do
      expect { subject.create(deserialize(create_data)) }.to raise_error(Verse::Error::Unauthorized)
    end

    it "cannot update" do
      expect { subject.update(deserialize(update_data)) }.to raise_error(Verse::Error::RecordNotFound)
    end

    it "cannot delete" do
      expect { subject.delete(template_org1_id) }.to raise_error(Verse::Error::RecordNotFound)
    end

    it "cannot unarchive" do
      expect { subject.unarchive(template_org1_id) }.to raise_error(Verse::Error::RecordNotFound)
    end

    it "cannot Save as template" do
      system = Verse::Auth::Context[:system]
      dataset_id = Dataset::Repository.new(system).create(
        project_id: project_org1,
        modality: "idah-video",
        labels: [],
        workflow_configuration: {},
        labeling_configuration: {}
      )
      base = Dataset::Repository.new(system).find!(dataset_id).label_config_version_id
      record = deserialize(
        data: {
          type: Resource::Dataset::LabelConfigTemplates,
          attributes: { name: "From dataset", source_dataset_id: dataset_id, base_version_id: base }
        }
      )

      expect { subject.create(record) }.to raise_error(Verse::Error::NotFound)
    end
  end
end

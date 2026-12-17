# frozen_string_literal: true

require "spec_helper"

# Annotators and reviewers are read-only on configs: they can read their
# dataset's current version and its own versions, but every config write is
# rejected the same way a dataset update by them is rejected today (the dataset
# is not in their update scope, so it reads as not found).
RSpec.describe LabelConfigVersion::Service, database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }
  let(:project_members) { ProjectMember::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }

  let(:valid_config) { { "tool" => { "values" => [], "properties" => [] } } }

  let!(:project_id) do
    projects.create(name: "Permissions", organization_id: 1, created_by_email: "system@example.com")
  end

  let!(:dataset_id) do
    datasets.create(
      project_id: project_id,
      modality: "video",
      labels: [],
      workflow_configuration: {},
      labeling_configuration: {}
    )
  end

  let!(:template_id) do
    templates.create(
      organization_id: 1,
      name: "Template",
      modality: "video",
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
  end
  let!(:template_version_id) do
    LabelConfigVersion::Service.new(system).create_template_version(template_id, valid_config)
  end

  # The dataset's own version 1, created with the dataset.
  let!(:own_version_id) { versions.index({ dataset_id: dataset_id }).first.id }

  # The dataset points at the template version, so a reader of the dataset can
  # read that version too.
  before do
    datasets.update!(dataset_id, { label_config_version_id: template_version_id })
  end

  %i[annotator reviewer].each do |role|
    context "as a #{role}", as: role do
      subject { described_class.new(current_auth_context) }

      let(:account_id) { current_auth_context.metadata[:id] }

      before do
        project_members.create(
          project_id: project_id,
          account_id: account_id,
          role: role.to_s,
          name: role.to_s,
          email: "#{role}@example.com",
          invited_by_id: 1
        )
        entries.create(
          project_id: project_id,
          dataset_id: dataset_id,
          status: "pending",
          wf_step: "annotate",
          assigned_to_id: account_id
        )
      end

      it "reads the dataset's current version" do
        expect(subject.show(template_version_id).id).to eq(template_version_id)
      end

      it "reads the dataset's own versions" do
        expect(subject.index({ dataset_id: dataset_id }).map(&:id)).to include(own_version_id)
      end

      it "cannot save a dataset version" do
        base = datasets.find!(dataset_id).label_config_version_id
        expect do
          subject.save_dataset_version(dataset_id, base, valid_config)
        end.to raise_error(Verse::Error::NotFound)
      end

      it "cannot apply a template version" do
        expect do
          subject.apply(template_version_id, [{ id: dataset_id }])
        end.to raise_error(Verse::Error::NotFound)
      end
    end
  end
end

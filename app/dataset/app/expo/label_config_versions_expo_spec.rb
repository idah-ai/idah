# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfigVersionsExpo, type: :exposition, database: true, as: :project_owner do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }
  let(:project_members) { ProjectMember::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }

  let(:valid_config) { { "tool" => { "values" => [], "properties" => [] } } }

  let!(:project_id) do
    projects.create(name: "Versions", organization_id: 1, created_by_email: "system@example.com")
  end
  let!(:other_project_id) do
    projects.create(name: "Other", organization_id: 2, created_by_email: "system@example.com")
  end

  # account 3 is a project_owner in project_id (org 1); account 6 owns a project
  # in org 2 only.
  let!(:owner_member) do
    project_members.create(
      project_id: project_id,
      account_id: 3,
      role: "project_owner",
      name: "Owner",
      email: "owner@example.com",
      invited_by_id: 1
    )
  end
  let!(:annotator_member) do
    project_members.create(
      project_id: project_id,
      account_id: 4,
      role: "annotator",
      name: "Annotator",
      email: "annotator@example.com",
      invited_by_id: 1
    )
  end
  let!(:foreign_owner_member) do
    project_members.create(
      project_id: other_project_id,
      account_id: 6,
      role: "project_owner",
      name: "Foreign",
      email: "foreign@example.com",
      invited_by_id: 1
    )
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
  let!(:other_dataset_id) do
    datasets.create(
      project_id: other_project_id,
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

  let(:dataset_version_id) { datasets.find!(dataset_id).label_config_version_id }

  def body
    JSON.parse(last_response.body, symbolize_names: true)
  end

  it "lists versions the caller can read" do
    get "/label_config_versions"

    expect(last_response.status).to eq(200)
    ids = deserialize(body).data.map(&:id)
    expect(ids).to include(dataset_version_id, template_version_id)
  end

  it "filters by dataset_id" do
    get "/label_config_versions?filter[dataset_id]=#{dataset_id}"

    expect(last_response.status).to eq(200)
    expect(deserialize(body).data.map(&:id)).to eq([dataset_version_id])
  end

  it "filters by template_id" do
    get "/label_config_versions?filter[template_id]=#{template_id}"

    expect(last_response.status).to eq(200)
    expect(deserialize(body).data.map(&:id)).to eq([template_version_id])
  end

  # `labeling_configuration` is not a column of `label_config_versions`; without
  # the blacklist the filter would reach the repository and raise a SQL error.
  it "ignores a blacklisted filter" do
    get "/label_config_versions?filter[labeling_configuration][tool]=x"

    expect(last_response.status).to eq(200)
    expect(deserialize(body).data.map(&:id)).to include(dataset_version_id, template_version_id)
  end

  it "shows a version" do
    get "/label_config_versions/#{dataset_version_id}"

    expect(last_response.status).to eq(200)
    expect(deserialize(body).id).to eq(dataset_version_id)
  end

  it "creates a dataset version" do
    post "/label_config_versions",
         {
           data: {
             type: Resource::Dataset::LabelConfigVersions,
             attributes: {
               dataset_id: dataset_id,
               base_version_id: dataset_version_id,
               labeling_configuration: valid_config
             }
           }
         }

    expect(last_response.status).to eq(201)
    expect(deserialize(body).version).to eq(2)
  end

  it "applies a template version to a dataset" do
    post "/label_config_versions/#{template_version_id}/apply",
         {
           datasets: [{ id: dataset_id }]
         }

    expect(last_response.status).to eq(200)
    expect(datasets.find!(dataset_id).label_config_version_id).to eq(template_version_id)
  end

  context "as an annotator with an assigned entry" do
    before do
      entries.create(
        project_id: project_id,
        dataset_id: dataset_id,
        status: "pending",
        wf_step: "annotate",
        assigned_to_id: 4
      )
      datasets.update!(dataset_id, { label_config_version_id: template_version_id })
    end

    it "reads the template version its dataset points at" do
      as_user(:annotator) { get "/label_config_versions/#{template_version_id}" }

      expect(last_response.status).to eq(200)
    end

    it "cannot read another template version" do
      other = LabelConfigVersion::Service.new(system).save_template_version(
        template_id, template_version_id, { "tool" => { "values" => [{ "id" => "cat" }], "properties" => [] } }
      )

      as_user(:annotator) { get "/label_config_versions/#{other.id}" }

      expect(last_response.status).to eq(404)
    end

    it "cannot create a version" do
      as_user(:annotator) do
        post "/label_config_versions",
             {
               data: {
                 type: Resource::Dataset::LabelConfigVersions,
                 attributes: {
                   dataset_id: dataset_id,
                   base_version_id: template_version_id,
                   labeling_configuration: valid_config
                 }
               }
             }
      end

      expect(last_response.status).to eq(404)
    end
  end

  context "as a project owner of another organization" do
    it "cannot read this project's dataset version" do
      as_user(:foreign_owner) { get "/label_config_versions/#{dataset_version_id}" }

      expect(last_response.status).to eq(404)
    end

    it "cannot apply onto this project's dataset" do
      as_user(:foreign_owner) do
        post "/label_config_versions/#{template_version_id}/apply", { datasets: [{ id: dataset_id }] }
      end

      expect(last_response.status).to eq(404)
    end
  end
end

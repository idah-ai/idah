# frozen_string_literal: true

require "spec_helper"

# The template popup requests `included[]=versions`. Verse's `has_many` converts
# the owner's primary key through the foreign key's type; a union type on
# `LabelConfigVersion::Record#template_id` has no converter and raised
# "unsupported field type: `[Integer, NilClass]`" (a 500). This drives the real
# request, with no service double, for each role that can read a template.
RSpec.describe "label config template versions include", type: :exposition, database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:project_members) { ProjectMember::Repository.new(system) }

  let!(:project_id) do
    projects.create(name: "Templates", organization_id: 1, created_by_email: "system@example.com")
  end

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

  let!(:version_id) do
    LabelConfigVersion::Service.new(system).create_template_version(
      template_id, { "tool" => { "values" => [], "properties" => [] } }
    )
  end

  def body
    JSON.parse(last_response.body, symbolize_names: true)
  end

  %i[admin org_owner project_owner].each do |role|
    it "returns the versions for #{role}" do
      as_user(role) { get "/label_config_templates/#{template_id}?included[]=versions" }

      expect(last_response.status).to eq(200)
      included = body[:included]
      expect(included.map { |record| record[:id] }).to include(version_id)
      expect(included.first[:attributes][:template_id]).to eq(template_id)
    end
  end
end

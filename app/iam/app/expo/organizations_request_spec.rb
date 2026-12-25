# frozen_string_literal: true

require "spec_helper"

RSpec.describe OrganizationsExpo, type: :exposition, database: true do
  before do
    repo = Organization::Repository.new(Verse::Auth::Context[:system])
    repo.create(id: 1, name: "Owned")
    repo.create(id: 2, name: "Membership")
    repo.create(id: 3, name: "Private")
  end

  def organization_ids(filters = {})
    get "/organizations?#{Rack::Utils.build_nested_query(filter: filters)}"
    expect(last_response.status).to eq(200)
    JSON.parse(last_response.body).fetch("data").map { |org| org.fetch("id").to_s }
  end

  context "as an organization owner", as: :org_owner do
    before do
      lookup = instance_double(ProjectMembership::Lookup, memberships_for: [double(organization_id: 2)])
      allow(ProjectMembership::Lookup).to receive(:new).and_return(lookup)
    end

    it "restricts the picker to owned IDs even when a project grants additional read access" do
      expect(organization_ids).to contain_exactly("1", "2")
      expect(organization_ids(id__in: ["1"])).to eq(["1"])
    end

    it "never expands read access through requested IDs" do
      expect(organization_ids(id__in: ["1", "3"])).to eq(["1"])
      expect(organization_ids(id__in: ["3"])).to be_empty
    end
  end

  it "combines ID filtering with name search for admins", as: :admin do
    expect(organization_ids(id__in: ["1", "2"], name__match: "Owned")).to eq(["1"])
    expect(organization_ids(id__in: ["2"], name__match: "Owned")).to be_empty
  end
end

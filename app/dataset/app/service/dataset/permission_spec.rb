# frozen_string_literal: true

require "spec_helper"

RSpec.describe Dataset::Service, database: true do
  let(:system_context) { Verse::Auth::Context[:system] }
  let(:project_repo) { Project::Repository.new(system_context) }
  let(:project_member_repo) { ProjectMember::Repository.new(system_context) }
  let(:dataset_repo) { Dataset::Repository.new(system_context) }
  let(:entry_repo) { Entry::Repository.new(system_context) }

  # Projects
  let!(:first_project_id) {
    project_repo.create(name: "Project 1", created_by_email: "system@example.com", organization_id: 1)
  }
  let!(:second_project_id) {
    project_repo.create(name: "Project 2", created_by_email: "system@example.com", organization_id: 1)
  }
  let(:third_project_id) {
    project_repo.create(name: "Project 3", created_by_email: "system@example.com", organization_id: 1)
  }

  # Accounts IDs
  let(:project_owner_account_id) { 3 }
  let(:annotator_account_id) { 4 }
  let(:reviewer_account_id) { 5 }
  let(:another_annotator_account_id) { 6 }

  # Project Members
  let(:project_owner_member_id) {
    project_member_repo.create(
      project_id: first_project_id,
      account_id: project_owner_account_id,
      role: "project_owner",
      email: "project_owner@example.com",
      invited_by_id: 1
    )
  }
  let(:annotator_member_id) {
    project_member_repo.create(
      project_id: first_project_id,
      account_id: annotator_account_id,
      role: "annotator",
      email: "annotator@example.com",
      invited_by_id: 1
    )
  }
  let(:reviewer_member_id) {
    project_member_repo.create(
      project_id: second_project_id,
      account_id: reviewer_account_id,
      role: "reviewer",
      email: "reviewer@example.com",
      invited_by_id: 1
    )
  }
  let(:another_annotator_member_id) {
    project_member_repo.create(
      project_id: third_project_id,
      account_id: another_annotator_account_id,
      role: "annotator",
      email: "annotator2@example.com",
      invited_by_id: 1
    )
  }

  # Datasets
  let(:first_dataset_id) {
    dataset_repo.create(
      name: "Dataset 1",
      project_id: first_project_id,
      modality: "video",
      workflow_configuration: {},
      labeling_configuration: {}
    )
  }
  let(:second_dataset_id) {
    dataset_repo.create(
      name: "Dataset 2",
      project_id: second_project_id,
      modality: "image",
      workflow_configuration: {},
      labeling_configuration: {}
    )
  }
  let(:third_dataset_id) {
    dataset_repo.create(
      name: "Dataset 3",
      project_id: third_project_id,
      modality: "video",
      workflow_configuration: {},
      labeling_configuration: {}
    )
  }

  # Entries
  let(:first_entry_id) {
    entry_repo.create(
      project_id: first_project_id,
      dataset_id: first_dataset_id,
      priority: 1,
      resource: "http://example.com/first.mp4",
      wf_step: "start",
      status: "pending",
      assigned_to_id: annotator_account_id,
    )
  }
  let(:second_entry_id) {
    entry_repo.create(
      project_id: second_project_id,
      dataset_id: second_dataset_id,
      priority: 1,
      resource: "http://example.com/second.mp4",
      wf_step: "start",
      status: "pending",
      assigned_to_id: reviewer_account_id,
    )
  }
  let(:third_entry_id) {
    entry_repo.create(
      project_id: third_project_id,
      dataset_id: third_dataset_id,
      priority: 1,
      resource: "http://example.com/third.mp4",
      wf_step: "start",
      status: "pending",
      assigned_to_id: another_annotator_account_id,
    )
  }

  # A config that passes the schema (each tool needs `values` and `properties`).
  let(:valid_config) { { "tool" => { "values" => [], "properties" => [] } } }
  let(:valid_config_sym) { { tool: { values: [], properties: [] } } }

  let(:update_data) do
    {
      data: {
        type: "dataset:datasets",
        id: first_dataset_id,
        attributes: {
          name: "Updated Dataset",
          modality: "image",
          labels: ["mouse", "deer"],
          labeling_configuration: valid_config,
          base_version_id: dataset_repo.find!(first_dataset_id).label_config_version_id,
          workflow_configuration: { status: "updated" },
          project_id: first_project_id
        }
      }
    }
  end

  let(:create_data) do
    {
      data: {
        type: "dataset:datasets",
        attributes: {
          name: "Created Dataset",
          modality: "image",
          labels: ["cat", "dog"],
          labeling_configuration: valid_config,
          workflow_configuration: { status: "created" },
        },
        relationships: {
          project: {
            data: { type: "dataset:projects", id: first_project_id }
          }
        }
      }
    }
  end

  # Permission: Organization Owner
  # ------------------------------------------------
  # Datasets         | index | create | update | delete
  # ------------------------------------------------
  # in owned Org     |  yes  |  yes   |   yes  |   yes
  # Not in owned Org |   x   |   x    |    x   |    x
  context "as Organization Owner", as: :org_owner do
    subject { described_class.new(current_auth_context) }

    before do
      @not_owned_org_project = project_repo.create(
        name: "Project xxx",
        created_by_email: "system@example.com",
        organization_id: 999
      )

      @not_owned_org_dataset = dataset_repo.create(
        name: "Dataset xxx",
        project_id: @not_owned_org_project,
        modality: "video",
        workflow_configuration: {},
        labeling_configuration: {}
      )
    end

    describe "with project in owned org scope" do
      it "can index" do
        [first_dataset_id, second_dataset_id, third_dataset_id]

        result = subject.index({})

        expect(result.count).to eq 3
        expect(result.map(&:project_id)).to all(satisfy { |pid| pid != @not_owned_org_project })
      end

      it "can create" do
        record = subject.create(deserialize(create_data))

        expect(record.project_id).to eq first_project_id
        expect(record.name).to eq "Created Dataset"
        expect(record.modality).to eq "image"
        expect(record.labels).to eq ["cat", "dog"]
        expect(record.labeling_configuration).to eq(valid_config_sym)
        expect(record.workflow_configuration).to eq({ status: "created" })
      end

      it "can update" do
        record = subject.update(deserialize(update_data))

        expect(record.name).to eq "Updated Dataset"
        expect(record.modality).to eq "image"
        expect(record.labels).to eq ["mouse", "deer"]
        expect(record.labeling_configuration).to eq(valid_config_sym)
        expect(record.workflow_configuration).to eq({ status: "updated" })
      end

      it "can delete" do
        subject.delete(first_dataset_id)

        # the record we tried to delete should not be there anymore
        expect { dataset_repo.find!(first_dataset_id) }.to raise_error(Verse::Error::RecordNotFound)
      end
    end

    describe "with project not in owned org scope" do
      it "cannot index" do
        result = subject.index({})

        expect(result.count).to eq 0
      end

      it "cannot create with project_id outside org scope" do
        create_data[:data][:relationships][:project][:data][:id] = @not_owned_org_project

        expect {
          subject.create(deserialize(create_data))
        }.to raise_error do |error|
          expect([Verse::Error::RecordNotFound, Verse::Error::Unauthorized]).to include(error.class)
        end
      end

      it "cannot update" do
        update_data[:data][:id] = @not_owned_org_dataset

        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(@not_owned_org_dataset)
        }.to raise_error(Verse::Error::RecordNotFound)

        # the record we tried to delete should still be there
        expect { dataset_repo.find!(@not_owned_org_dataset) }.not_to raise_error(Verse::Error::RecordNotFound)
      end
    end
  end

  # Permission: Organization Owner acting through a membership on a FOREIGN project
  # ------------------------------------------------
  # An org_owner of Org A who is a member of a project in Org B is evaluated on
  # that project with their membership role, not org_owner powers. Creating a
  # dataset requires effective rank >= project_owner.
  context "as Organization Owner with a membership on a foreign project", as: :org_owner do
    subject { described_class.new(current_auth_context) }

    let(:foreign_project_id) do
      project_repo.create(name: "Foreign Project", created_by_email: "system@example.com", organization_id: 999)
    end
    let(:foreign_dataset_id) do
      dataset_repo.create(
        name: "Foreign Dataset",
        project_id: foreign_project_id,
        modality: "video",
        workflow_configuration: {},
        labeling_configuration: {}
      )
    end

    describe "as a project_owner member of the foreign project" do
      before do
        project_member_repo.create(
          project_id: foreign_project_id,
          account_id: current_auth_context.metadata[:id],
          role: "project_owner",
          email: "org_owner@example.com",
          invited_by_id: 1
        )
      end

      it "can create a dataset on the foreign project (project_owner rank)" do
        create_data[:data][:relationships][:project][:data][:id] = foreign_project_id

        record = subject.create(deserialize(create_data))

        expect(record.project_id).to eq foreign_project_id
      end
    end

    describe "as a reviewer member of the foreign project" do
      before do
        project_member_repo.create(
          project_id: foreign_project_id,
          account_id: current_auth_context.metadata[:id],
          role: "reviewer",
          email: "org_owner@example.com",
          invited_by_id: 1
        )
      end

      it "rejects dataset creation on the foreign project (reviewer rank < project_owner)" do
        create_data[:data][:relationships][:project][:data][:id] = foreign_project_id

        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "can index the foreign dataset (reviewer read access via membership)" do
        foreign_dataset_id
        entry_repo.create(
          project_id: foreign_project_id,
          dataset_id: foreign_dataset_id,
          priority: 1,
          resource: "http://example.com/foreign.mp4",
          wf_step: "start",
          status: "pending",
          assigned_to_id: current_auth_context.metadata[:id]
        )

        result = subject.index({})

        expect(result.map(&:id)).to include(foreign_dataset_id)
      end

      it "grants nothing on the foreign project when the membership is disabled" do
        member = project_member_repo.find_by!(
          { project_id: foreign_project_id, account_id: current_auth_context.metadata[:id] }
        )
        project_member_repo.delete(member.id) # soft delete
        foreign_dataset_id

        result = subject.index({})

        expect(result.map(&:id)).not_to include(foreign_dataset_id)
      end
    end
  end

  # Permission: Project Owner
  # ------------------------------------------------
  # Datasets      | index | create | update | delete
  # ------------------------------------------------
  # Assigned      |  yes  |  yes   |   yes  |   yes
  # Not Assigned  |   x   |   x    |    x   |    x
  context "as Project Owner", as: :project_owner do
    subject { described_class.new(current_auth_context) }

    before do
      project_owner_member_id # Assign user to project
    end

    describe "with assigned project" do
      it "can index" do
        # Setup: Create datasets as "Project Owner" can see all datasets in assigned project
        first_dataset_id # assigned
        second_dataset_id # not assigned
        third_dataset_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.first.id).to eq first_dataset_id
      end

      it "can create" do
        record = subject.create(deserialize(create_data))

        expect(record.project_id).to eq first_project_id
        expect(record.name).to eq "Created Dataset"
        expect(record.modality).to eq "image"
        expect(record.labels).to eq ["cat", "dog"]
        expect(record.labeling_configuration).to eq(valid_config_sym)
        expect(record.workflow_configuration).to eq({ status: "created" })
      end

      it "can update" do
        record = subject.update(deserialize(update_data))

        expect(record.name).to eq "Updated Dataset"
        expect(record.modality).to eq "image"
        expect(record.labels).to eq ["mouse", "deer"]
        expect(record.labeling_configuration).to eq(valid_config_sym)
        expect(record.workflow_configuration).to eq({ status: "updated" })
      end

      it "can delete" do
        subject.delete(first_dataset_id)

        expect {
          subject.show(first_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end

    describe "with assigned project and disabled project member" do
      before do
        project_member_repo.delete(project_owner_member_id) # soft delete
      end

      it "cannot index" do
        # Setup: create note feed to test visibility
        first_dataset_id # assigned

        result = subject.index({})

        expect(result.count).to eq 0
      end
    end

    describe "with not assigned project" do
      it "cannot index" do
        # Setup: Create datasets as "Project Owner" can see all datasets in assigned project
        first_dataset_id # assigned
        second_dataset_id # not assigned
        third_dataset_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.map(&:id)).to_not include second_dataset_id, third_dataset_id
      end

      it "cannot create" do
        create_data[:data][:relationships][:project][:data][:id] = second_project_id

        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "cannot update" do
        update_data[:data][:id] = second_dataset_id

        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(second_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end
  end

  # Permission: Annotator
  # ------------------------------------------------
  # Datasets      | index | create | update | delete
  # ------------------------------------------------
  # Assigned      |    yes (assigned entries only)
  # Not Assigned  |   x   |   x    |    x   |    x
  context "as Annotator", as: :annotator do
    subject { described_class.new(current_auth_context) }

    before do
      annotator_member_id # Assign user to project
    end

    describe "with assigned project and assigned entries" do
      it "can index" do
        # Setup: Create entries as "Annotator" datasets are accessed via assigned entries
        first_entry_id # assigned
        second_entry_id # not assigned
        third_entry_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.first.id).to eq first_dataset_id
      end

      it "cannot create" do
        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "cannot update" do
        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(first_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end

    describe "with assigned project and disabled project member" do
      before do
        project_member_repo.delete(annotator_member_id) # soft delete
      end

      it "cannot index" do
        # Setup: create note feed to test visibility
        first_entry_id # assigned

        result = subject.index({})

        expect(result.count).to eq 0
      end
    end

    describe "with assigned project and not assigned entries" do
      before do
        # Add annotator member to third project
        project_member_repo.create(
          project_id: third_project_id,
          account_id: annotator_account_id,
          role: "annotator",
          email: "annotator@example.com",
          invited_by_id: 1
        )
      end

      it "cannot index" do
        # Setup: Create entries as "Annotator" datasets are accessed via assigned entries
        first_entry_id # assigned
        second_entry_id # not assigned
        third_entry_id # not assigned

        # Ensure that the annotator is a member of the third project
        member = project_member_repo.find_by!({ account_id: annotator_account_id, project_id: third_project_id })
        expect(member.project_id).to eq third_project_id

        # Ensure that the annotator cannot see unassigned entries in the third project
        result = subject.index({})
        expect(result.count).to eq 1
        expect(result.first.id).to_not eq third_dataset_id
      end
    end

    describe "with not assigned project" do
      it "cannot index" do
        # Setup: Create entries as "Annotator" datasets are accessed via assigned entries
        first_entry_id # assigned
        second_entry_id # not assigned
        third_entry_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.map(&:id)).to_not include second_dataset_id, third_dataset_id
      end

      it "cannot create" do
        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "cannot update" do
        update_data[:data][:id] = second_dataset_id

        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(second_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end
  end

  # Permission: Reviewer
  # ------------------------------------------------
  # Datasets      | index | create | update | delete
  # ------------------------------------------------
  # Assigned      |    yes (assigned entries only)
  # Not Assigned  |   x   |   x    |    x   |    x
  context "as Reviewer", as: :reviewer do
    subject { described_class.new(current_auth_context) }

    before do
      reviewer_member_id # Assign user to project
    end

    describe "with assigned project and assigned entries" do
      it "can index" do
        # Setup: Create entries as "Reviewer" datasets are accessed via assigned entries
        first_entry_id # not assigned
        second_entry_id # assigned
        third_entry_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.first.id).to eq second_dataset_id
      end

      it "cannot create" do
        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "cannot update" do
        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(first_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end

    describe "with assigned project and disabled project member" do
      before do
        project_member_repo.delete(reviewer_member_id) # soft delete
      end

      it "cannot index" do
        # Setup: create note feed to test visibility
        second_entry_id # assigned

        result = subject.index({})

        expect(result.count).to eq 0
      end
    end

    describe "with assigned project and not assigned entries" do
      before do
        # Add annotator member to third project
        project_member_repo.create(
          project_id: third_project_id,
          account_id: reviewer_account_id,
          role: "reviewer",
          email: "reviewer@example.com",
          invited_by_id: 1
        )
      end

      it "cannot index" do
        # Setup: Create entries as "Annotator" datasets are accessed via assigned entries
        first_entry_id # not assigned
        second_entry_id # assigned
        third_entry_id # not assigned

        # Ensure that the annotator is a member of the third project
        member = project_member_repo.find_by!({ account_id: reviewer_account_id, project_id: third_project_id })
        expect(member.project_id).to eq third_project_id

        # Ensure that the annotator cannot see unassigned entries in the third project
        result = subject.index({})
        expect(result.count).to eq 1
        expect(result.first.id).to_not eq third_dataset_id
      end
    end

    describe "with not assigned project" do
      it "cannot index" do
        # Setup: Create entries as "Reviewer" datasets are accessed via assigned entries
        first_entry_id # not assigned
        second_entry_id # assigned
        third_entry_id # not assigned

        result = subject.index({})

        expect(result.count).to eq 1
        expect(result.map(&:id)).to_not include first_dataset_id, third_dataset_id
      end

      it "cannot create" do
        expect {
          subject.create(deserialize(create_data))
        }.to raise_error(
          Verse::Error::Unauthorized,
          "You do not have permission to create dataset on this project"
        )
      end

      it "cannot update" do
        update_data[:data][:id] = second_dataset_id

        expect {
          subject.update(deserialize(update_data))
        }.to raise_error(Verse::Error::RecordNotFound)
      end

      it "cannot delete" do
        expect {
          subject.delete(second_dataset_id)
        }.to raise_error(Verse::Error::RecordNotFound)
      end
    end
  end
end

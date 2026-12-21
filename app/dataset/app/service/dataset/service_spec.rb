# frozen_string_literal: true

require "spec_helper"

RSpec.describe Dataset::Service, database: true do
  let(:auth_context){ Verse::Auth::Context.new }

  subject { described_class.new(auth_context) }

  let(:repo) { Dataset::Repository.new(auth_context) }
  let(:project_repo) { Project::Repository.new(auth_context) }
  let(:system) { Verse::Auth::Context[:system] }

  # A config that passes the schema (each tool needs `values` and `properties`).
  # `valid_config` is the input form (string keys); `valid_config_sym` is the
  # decoded form the JSON encoder returns.
  let(:valid_config) { { "tool" => { "values" => [{ "id" => "cat" }], "properties" => [] } } }
  let(:valid_config_sym) { { tool: { values: [{ id: "cat" }], properties: [] } } }
  # A config that differs from `valid_config`, so a save writes a new version.
  let(:moved_config) { { "tool" => { "values" => [{ "id" => "dog" }], "properties" => [] } } }

  # A template in the given organization/modality with a version 1 holding
  # `valid_config`. Returns the template id.
  def create_template(modality: "image_labeling", organization_id: 1)
    template_id = LabelConfigTemplate::Repository.new(system).create(
      organization_id: organization_id,
      name: "Template",
      modality: modality,
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
    LabelConfigVersion::Service.new(system).create_template_version(template_id, valid_config)
    template_id
  end

  # The dataset -> version key is DEFERRABLE INITIALLY DEFERRED, so inside the
  # spec's rolled-back transaction it is never checked at commit. Force the
  # pending checks now, to prove a dataset and its version were both written.
  def check_deferred_constraints!
    repo.client { |db| db.execute("SET CONSTRAINTS ALL IMMEDIATE") }
  end

  let!(:project_id) do
    project_repo.create(
      name: "Test Project",
      description: "A test project",
      created_by_email: "user@example.com",
      organization_id: 1
    )
  end

  let(:attributes) do
    {
      modality: "image_labeling",
      labels: ["cat", "dog"],
      labeling_configuration: {},
      workflow_configuration: {},
      project_id: project_id
    }
  end

  describe "delivery date validation" do
    let!(:dataset_id) { repo.create(attributes.merge(delivery_date: Date.today - 10)) }

    def date_update(attrs)
      subject.update(deserialize(data: { type: Resource::Dataset::Datasets, id: dataset_id, attributes: attrs }))
    end

    it "rejects an explicitly selected past date on creation" do
      allow(subject).to receive(:authorize_creation).and_return(true)
      record = deserialize(
        data: {
          type: Resource::Dataset::Datasets,
          attributes: attributes.merge(delivery_date: Date.today - 1),
          relationships: { project: { data: { type: Resource::Dataset::Projects, id: project_id } } }
        }
      )
      expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed)
    end

    it "rejects a changed past date" do
      expect { date_update(delivery_date: Date.today - 1) }.to raise_error(Verse::Error::ValidationFailed)
    end

    it "accepts today and future dates" do
      expect(date_update(delivery_date: Date.today).delivery_date).to eq(Date.today)
      expect(date_update(delivery_date: Date.today + 1).delivery_date).to eq(Date.today + 1)
    end

    it "allows unchanged past dates and unrelated updates" do
      expect(date_update(name: "Renamed", delivery_date: Date.today - 10).name).to eq("Renamed")
      expect(date_update(name: "Again").delivery_date).to eq(Date.today - 10)
    end

    it "allows clearing a past date" do
      expect(date_update(delivery_date: nil).delivery_date).to be_nil
    end
  end

  describe "#index" do
    it "returns all datasets" do
      dataset1_id = repo.create(attributes)
      dataset2_id = repo.create(attributes.merge(labels: ["bird", "fish"]))

      result = subject.index

      expect(result.count).to eq(2)
      expect(result.map(&:id)).to include(dataset1_id, dataset2_id)
    end

    it "returns datasets with pagination" do
      repo.create(attributes)
      repo.create(attributes.merge(labels: ["bird", "fish"]))

      result = subject.index({}, page: 1, items_per_page: 1)

      expect(result.count).to eq(1)
    end

    it "returns datasets with filter" do
      dataset1_id = repo.create(attributes)
      repo.create(attributes.merge(labels: ["bird", "fish"]))

      result = subject.index({ id: dataset1_id })

      expect(result.count).to eq(1)
      expect(result.first.id).to eq(dataset1_id)
    end
  end

  describe "#create" do
    it "creates a new dataset" do
      record = deserialize(
        {
          data: {
            type: "datasets",
            attributes: attributes,
            relationships: {
              project: {
                data: {
                  type: "projects",
                  id: project_id
                }
              }
            }
          }
        }
      )
      dataset = subject.create(record)
      expect(dataset.modality).to eq("image_labeling")
      expect(dataset.labels).to eq(["cat", "dog"])
      check_deferred_constraints!
    end

    it "points at a template's latest version when given a template id" do
      template_id = create_template
      version_id = LabelConfigVersion::Repository.new(system).latest_for_template(template_id).id

      record = deserialize(
        data: {
          type: "datasets",
          attributes: attributes.except(:labeling_configuration).merge(label_config_template_id: template_id),
          relationships: { project: { data: { type: "projects", id: project_id } } }
        }
      )

      dataset = subject.create(record)

      expect(dataset.label_config_version_id).to eq(version_id)
      expect(dataset.labeling_configuration).to eq(valid_config_sym)
      check_deferred_constraints!
    end

    it "writes an own version 1 holding the given config" do
      record = deserialize(
        data: {
          type: "datasets",
          attributes: attributes.merge(labeling_configuration: valid_config),
          relationships: { project: { data: { type: "projects", id: project_id } } }
        }
      )

      dataset = subject.create(record)

      expect(dataset.label_config_version_number).to eq(1)
      expect(dataset.labeling_configuration).to eq(valid_config_sym)
      check_deferred_constraints!
    end

    it "writes an empty own version 1 when given neither" do
      record = deserialize(
        data: {
          type: "datasets",
          attributes: attributes.except(:labeling_configuration),
          relationships: { project: { data: { type: "projects", id: project_id } } }
        }
      )

      dataset = subject.create(record)

      expect(dataset.label_config_version_number).to eq(1)
      expect(dataset.labeling_configuration).to eq({})
      check_deferred_constraints!
    end

    it "rejects both a template id and a config" do
      template_id = create_template
      record = deserialize(
        data: {
          type: "datasets",
          attributes: attributes.merge(label_config_template_id: template_id),
          relationships: { project: { data: { type: "projects", id: project_id } } }
        }
      )

      expect { subject.create(record) }.to raise_error(Verse::Error::ValidationFailed, /not both/)
    end

    it "ignores a client-sent version id" do
      other_project = project_repo.create(
        name: "Other", description: "x", created_by_email: "user@example.com", organization_id: 2
      )
      foreign_dataset_id = repo.create(attributes.merge(project_id: other_project))
      foreign_version_id = repo.find!(foreign_dataset_id).label_config_version_id

      record = deserialize(
        data: {
          type: "datasets",
          attributes: attributes.except(:labeling_configuration).merge(
            label_config_version_id: foreign_version_id, label_config_generation: 99
          ),
          relationships: { project: { data: { type: "projects", id: project_id } } }
        }
      )

      dataset = subject.create(record)

      expect(dataset.label_config_version_id).not_to eq(foreign_version_id)
      expect(dataset.label_config_generation).to eq(0)
      check_deferred_constraints!
    end
  end

  describe "#show" do
    it "shows a dataset" do
      dataset_id = repo.create(attributes)

      found_dataset = subject.show(dataset_id)
      expect(found_dataset.id).to eq(dataset_id)
    end

    def create_entry_and_annotations(dataset_id, categories)
      entry_id = Entry::Repository.new(system).create(
        project_id: project_id, dataset_id: dataset_id, status: "pending", wf_step: "start"
      )
      annotation_repo = Annotation::Repository.new(system)
      categories.each do |category|
        annotation_repo.create(
          project_id: project_id,
          dataset_id: dataset_id,
          entry_id: entry_id,
          shape_type: "tool",
          category: category,
          properties: {},
          shape_args: {},
          created_by_email: "system@example.com"
        )
      end
    end

    it "returns the live valid / invalid / unchecked annotation counts" do
      dataset_id = repo.create(attributes.merge(labeling_configuration: valid_config))
      create_entry_and_annotations(dataset_id, %w[cat bird])

      found = subject.show(dataset_id)
      expect(found.label_config_valid_count).to eq(1)
      expect(found.label_config_invalid_count).to eq(1)
      expect(found.label_config_unchecked_count).to eq(0)
    end

    it "raises the unchecked count right after a move" do
      dataset_id = repo.create(attributes.merge(labeling_configuration: valid_config))
      create_entry_and_annotations(dataset_id, %w[cat])

      expect(subject.show(dataset_id).label_config_unchecked_count).to eq(0)

      # A move (a new version) makes the annotation unchecked until the sweep
      # reaches it. The new config differs, so a version is written.
      LabelConfigVersion::Service.new(system).save_dataset_version(
        dataset_id, repo.find!(dataset_id).label_config_version_id, moved_config
      )

      found = subject.show(dataset_id)
      expect(found.label_config_unchecked_count).to eq(1)
      expect(found.label_config_valid_count).to eq(0)
    end

    it "does not count system shapes in the unchecked count" do
      allow(PluginSystem::SystemShapes).to receive(:for_all).and_return(Set["tool:done-area"])
      dataset_id = repo.create(attributes.merge(labeling_configuration: valid_config))
      entry_id = Entry::Repository.new(system).create(
        project_id: project_id, dataset_id: dataset_id, status: "pending", wf_step: "start"
      )
      Annotation::Repository.new(system).create(
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        shape_type: "tool:done-area",
        category: "done_area",
        properties: {},
        shape_args: {},
        created_by_email: "system@example.com"
      )

      # A move makes the annotation unchecked until the sweep reaches it.
      LabelConfigVersion::Service.new(system).save_dataset_version(
        dataset_id, repo.find!(dataset_id).label_config_version_id, moved_config
      )

      expect(subject.show(dataset_id).label_config_unchecked_count).to eq(0)
    end
  end

  describe "#update" do
    it "updates a dataset" do
      dataset_id = repo.create(attributes)

      record = deserialize(
        {
          data: {
            type: "datasets",
            id: dataset_id,
            attributes: {
              labels: ["cat", "dog", "bird"],
            }
          }
        }
      )

      subject.update(record)

      updated_dataset = repo.find!(dataset_id)
      expect(updated_dataset.labels).to eq(["cat", "dog", "bird"])
    end

    it "moves the dataset onto a template's latest version" do
      dataset_id = repo.create(attributes)
      template_id = create_template
      version_id = LabelConfigVersion::Repository.new(system).latest_for_template(template_id).id

      record = deserialize(
        data: {
          type: "datasets",
          id: dataset_id,
          attributes: {
            label_config_template_id: template_id,
            base_version_id: repo.find!(dataset_id).label_config_version_id
          }
        }
      )

      subject.update(record)

      expect(repo.find!(dataset_id).label_config_version_id).to eq(version_id)
    end

    it "writes the dataset's own next version from a config" do
      dataset_id = repo.create(attributes)
      base = repo.find!(dataset_id).label_config_version_id

      record = deserialize(
        data: {
          type: "datasets",
          id: dataset_id,
          attributes: { labeling_configuration: valid_config, base_version_id: base }
        }
      )

      subject.update(record)

      updated = repo.find!(dataset_id)
      expect(updated.label_config_version_id).not_to eq(base)
      expect(updated.label_config_version_number).to eq(2)
      expect(updated.labeling_configuration).to eq(valid_config_sym)
    end

    it "writes no version for a plain edit" do
      dataset_id = repo.create(attributes)
      base = repo.find!(dataset_id).label_config_version_id

      record = deserialize(
        data: { type: "datasets", id: dataset_id, attributes: { name: "Renamed" } }
      )

      subject.update(record)

      expect(repo.find!(dataset_id).label_config_version_id).to eq(base)
    end

    it "rejects both a template id and a config" do
      dataset_id = repo.create(attributes)
      template_id = create_template

      record = deserialize(
        data: {
          type: "datasets",
          id: dataset_id,
          attributes: {
            label_config_template_id: template_id,
            labeling_configuration: valid_config,
            base_version_id: repo.find!(dataset_id).label_config_version_id
          }
        }
      )

      expect { subject.update(record) }.to raise_error(Verse::Error::ValidationFailed, /not both/)
    end

    it "rejects a config without base_version_id" do
      dataset_id = repo.create(attributes)

      record = deserialize(
        data: {
          type: "datasets",
          id: dataset_id,
          attributes: { labeling_configuration: valid_config }
        }
      )

      expect { subject.update(record) }.to raise_error(Verse::Error::ValidationFailed, /base_version_id/)
    end

    it "rejects a stale base" do
      dataset_id = repo.create(attributes)
      stale = repo.find!(dataset_id).label_config_version_id
      # Move the dataset so the base is stale.
      LabelConfigVersion::Service.new(system).save_dataset_version(dataset_id, stale, valid_config)

      record = deserialize(
        data: {
          type: "datasets",
          id: dataset_id,
          attributes: { labeling_configuration: valid_config, base_version_id: stale }
        }
      )

      expect { subject.update(record) }.to raise_error(Verse::Error::ValidationFailed, /moved/)
    end
  end

  describe "#delete" do
    it "deletes a dataset" do
      dataset_id = repo.create(attributes)
      subject.delete(dataset_id)
      expect { repo.find!(dataset_id) }.to raise_error(Verse::Error::NotFound)
    end

    it "cannot delete a dataset with in_progress or completed status" do
      dataset_id = repo.create(attributes)
      updating_record = deserialize(
        {
          data: {
            type: "datasets",
            id: dataset_id,
            attributes: {
              status: "in_progress"
            }
          }
        }
      )
      subject.update(updating_record)

      expect {
        subject.delete(dataset_id)
      }.to raise_error(
        Verse::Error::Unauthorized,
        "Unable to delete in progress or completed dataset"
      )

      updating_record = deserialize(
        {
          data: {
            type: "datasets",
            id: dataset_id,
            attributes: {
              status: "completed"
            }
          }
        }
      )
      subject.update(updating_record)

      expect {
        subject.delete(dataset_id)
      }.to raise_error(
        Verse::Error::Unauthorized,
        "Unable to delete in progress or completed dataset"
      )
    end
  end

  describe "#notify_dataset_completed" do
    let(:project_member_repo) { ProjectMember::Repository.new(auth_context) }
    let(:dataset_id) { repo.create(attributes.merge(name: "Test Dataset")) }

    before do
      # Create project owner member
      project_member_repo.create(
        project_id: project_id,
        account_id: 123,
        invited_by_id: 1,
        email: "owner@example.com",
        name: "Project Owner",
        role: "project_owner"
      )

      # Mock the notification service
      allow(::Service::Notification).to receive(:email)
    end

    it "sends notification to project owners when dataset is completed" do
      subject.notify_dataset_completed(dataset_id)

      expect(::Service::Notification).to have_received(:email).with(
        hash_including(
          to: "owner@example.com",
          title: "Dataset has been Completed",
          category: "dataset_completed",
          recipient_id: 123,
          dataset_name: "Test Dataset",
          project_name: "Test Project",
          recipient_name: "Project Owner"
        )
      )
    end

    it "sends notification to all project owners" do
      # Create another project owner
      project_member_repo.create(
        project_id: project_id,
        account_id: 456,
        email: "owner2@example.com",
        name: "Project Owner 2",
        role: "project_owner",
        invited_by_id: 1
      )

      subject.notify_dataset_completed(dataset_id)

      expect(::Service::Notification).to have_received(:email).exactly(2).times
    end

    it "does not send notification to non-owner members" do
      # Create a non-owner member
      project_member_repo.create(
        project_id: project_id,
        account_id: 789,
        email: "member@example.com",
        name: "Regular Member",
        role: "project_member",
        invited_by_id: 1
      )

      subject.notify_dataset_completed(dataset_id)

      # Should only send to the one owner, not the regular member
      expect(::Service::Notification).to have_received(:email).once
    end
  end

  describe "#duplicate" do
    let!(:original_dataset_id) do
      repo.create(
        attributes.merge(
          name: "Original Dataset",
          entries_total_count: 0
        )
      )
    end

    before do
      allow(subject).to receive(:authorize_creation).and_return(true)
    end

    it "resets the duplicated deadline and preserves the original" do
      date = Date.today + 10
      repo.update!(original_dataset_id, { delivery_date: date })
      duplicated = subject.duplicate(original_dataset_id)
      expect(duplicated.delivery_date).to be_nil
      expect(repo.find!(original_dataset_id).delivery_date).to eq(date)
      check_deferred_constraints!
    end

    it "duplicates the dataset with basic fields reset" do
      duplicated = subject.duplicate(original_dataset_id)

      expect(duplicated.id).not_to eq(original_dataset_id)
      expect(duplicated.name).to eq("Original Dataset - duplicated")
      expect(duplicated.status).to eq("pending")
      expect(duplicated.entries_total_count).to eq(0)
      expect(duplicated.entries_completed_count).to eq(0)
      expect(duplicated.entries_in_progress_count).to eq(0)
      check_deferred_constraints!
    end

    it "points at the source's template version when it is on the latest version" do
      template_id = create_template
      version_id = LabelConfigVersion::Repository.new(system).latest_for_template(template_id).id
      repo.update!(original_dataset_id, { label_config_version_id: version_id })

      duplicated = subject.duplicate(original_dataset_id, with_labels: true)

      expect(duplicated.label_config_version_id).to eq(version_id)
      check_deferred_constraints!
    end

    it "copies the source's own config when it is not on a template" do
      duplicated = subject.duplicate(original_dataset_id, with_labels: true)

      expect(duplicated.label_config_version_id)
        .not_to eq(repo.find!(original_dataset_id).label_config_version_id)
      expect(duplicated.label_config_version_number).to eq(1)
      expect(duplicated.labeling_configuration).to eq({})
      check_deferred_constraints!
    end

    it "copies the source's config when its template is archived" do
      template_id = create_template
      version_id = LabelConfigVersion::Repository.new(system).latest_for_template(template_id).id
      repo.update!(original_dataset_id, { label_config_version_id: version_id })
      LabelConfigTemplate::Repository.new(system).update!(template_id, { archived_at: Time.now })

      duplicated = subject.duplicate(original_dataset_id, with_labels: true)

      expect(duplicated.label_config_version_id).not_to eq(version_id)
      expect(duplicated.labeling_configuration).to eq(valid_config_sym)
      check_deferred_constraints!
    end

    it "rejects a duplicate with labels from an invalid config" do
      versions = LabelConfigVersion::Repository.new(system)
      invalid_id = versions.create(
        dataset_id: original_dataset_id,
        version: versions.next_version(dataset_id: original_dataset_id),
        labeling_configuration: { "tool" => { "values" => "nope" } }
      )
      repo.update!(original_dataset_id, { label_config_version_id: invalid_id })

      expect { subject.duplicate(original_dataset_id, with_labels: true) }
        .to raise_error(
          Verse::Error::ValidationFailed,
          "fix the config first: tool.values: must be an array; tool.properties: is required"
        )
    end

    it "calls duplicate on repository when dataset has entries" do
      repo.update!(original_dataset_id, { entries_total_count: 5 })

      allow(subject.send(:datasets)).to receive(:duplicate)

      duplicated = subject.duplicate(
        original_dataset_id,
        entry_ids: [1, 2, 3],
        with_annotations: true
      )

      expect(subject.send(:datasets)).to have_received(:duplicate).with(
        duplicated.id,
        duping_dataset_id: original_dataset_id,
        entry_ids: [1, 2, 3],
        with_annotations: true
      )
      check_deferred_constraints!
    end

    it "copies the feedback configuration to the duplicated dataset" do
      repo.update!(
        original_dataset_id,
        { feedback_configuration: {
          "aB3kF9mN2q" => { label: "Fix this", description: "Annotation is misaligned" }
        } }
      )

      duplicated = subject.duplicate(original_dataset_id)

      expect(duplicated.feedback_configuration).to eq(
        aB3kF9mN2q: { label: "Fix this", description: "Annotation is misaligned" }
      )
      check_deferred_constraints!
    end
  end

  describe "#update_feedback_configuration" do
    let(:system_repo) { Dataset::Repository.new(Verse::Auth::Context[:system]) }
    let!(:dataset_id) { repo.create(attributes) }

    before do
      system_repo.update!(
        dataset_id,
        { feedback_configuration: {
          "keep_key" => { label: "Keep me" },
          "delete_key" => { label: "Delete me" }
        } }
      )
    end

    it "adds new items and keeps existing ones" do
      new_config = {
        "keep_key" => { label: "Keep me" },
        "delete_key" => { label: "Delete me" },
        "new_key" => { label: "New item", description: "Just added" }
      }

      result = subject.update_feedback_configuration(dataset_id, new_config)

      expect(result.keys).to match_array(%i[keep_key new_key delete_key])
      expect(result[:new_key][:label]).to eq("New item")
    end

    it "deletes an item that is not referenced by any note" do
      new_config = { "keep_key" => { label: "Keep me" } }

      result = subject.update_feedback_configuration(dataset_id, new_config)

      expect(result.key?(:delete_key)).to be false
    end

    it "raises error when a deleted key is used by a note" do
      system_note_repo = NoteFeed::Repository.new(Verse::Auth::Context[:system])
      entry_id = Entry::Repository.new(Verse::Auth::Context[:system]).create(
        priority: 1,
        resource: "http://example.com/img.jpg",
        wf_step: "review",
        status: "in_progress",
        assigned_to_id: 1,
        project_id: project_id,
        dataset_id: dataset_id
      )

      system_note_repo.create(
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        anchor_type: "entry",
        feedback_keys: ["delete_key"],
        content_md: nil,
        created_by_email: "user@example.com"
      )

      new_config = { "keep_key" => { label: "Keep me" } }

      expect {
        subject.update_feedback_configuration(dataset_id, new_config)
      }.to raise_error(Verse::Error::ValidationFailed, /already used by a note/)
    end

    it "updates an existing item's label" do
      new_config = {
        "keep_key" => { label: "Updated label" },
        "delete_key" => { label: "Delete me" }
      }

      result = subject.update_feedback_configuration(dataset_id, new_config)

      expect(result[:keep_key][:label]).to eq("Updated label")
    end

    context "structural validation" do
      it "raises when an item has no label" do
        expect do
          subject.update_feedback_configuration(
            dataset_id,
            { "new_key" => { description: "no label" } }
          )
        end.to raise_error(Verse::Error::ValidationFailed, /Invalid feedback configuration/)
      end

      it "raises when an item label is empty" do
        expect do
          subject.update_feedback_configuration(
            dataset_id,
            { "new_key" => { label: "" } }
          )
        end.to raise_error(Verse::Error::ValidationFailed, /can't be empty/)
      end

      it "raises when an item is not an object" do
        expect do
          subject.update_feedback_configuration(
            dataset_id,
            { "new_key" => "not a hash" }
          )
        end.to raise_error(Verse::Error::ValidationFailed, /Invalid feedback configuration/)
      end

      it "raises when the configuration is not an object" do
        expect do
          subject.update_feedback_configuration(dataset_id, [])
        end.to raise_error(Verse::Error::ValidationFailed, /Invalid feedback configuration/)
      end

      it "accepts an empty configuration" do
        result = subject.update_feedback_configuration(dataset_id, {})

        expect(result).to eq({})
      end
    end
  end

  describe "#feedback_keys_in_use" do
    let!(:dataset_id) { repo.create(attributes) }

    it "returns an empty array when no notes use feedback keys" do
      result = subject.feedback_keys_in_use(dataset_id)
      expect(result[:keys]).to eq([])
    end

    it "returns distinct feedback keys referenced by notes" do
      system_note_repo = NoteFeed::Repository.new(Verse::Auth::Context[:system])
      entry_id = Entry::Repository.new(Verse::Auth::Context[:system]).create(
        priority: 1,
        resource: "http://example.com/img.jpg",
        wf_step: "review",
        status: "in_progress",
        assigned_to_id: 1,
        project_id: project_id,
        dataset_id: dataset_id
      )

      system_note_repo.create(
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        anchor_type: "entry",
        feedback_keys: %w[key1 key2],
        content_md: nil,
        created_by_email: "user@example.com"
      )
      system_note_repo.create(
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        anchor_type: "entry",
        feedback_keys: %w[key2 key3],
        content_md: nil,
        created_by_email: "user@example.com"
      )

      result = subject.feedback_keys_in_use(dataset_id)

      expect(result[:keys]).to match_array(%w[key1 key2 key3])
    end
  end
end

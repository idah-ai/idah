# frozen_string_literal: true

require "spec_helper"

RSpec.describe AnnotationChange::Repository, database: true do
  let(:auth_context) { Verse::Auth::Context.new }

  subject { described_class.new(auth_context) }

  let(:system_context) { Verse::Auth::Context[:system] }
  let(:project_repo) { Project::Repository.new(system_context) }
  let(:dataset_repo) { Dataset::Repository.new(system_context) }
  let(:entry_repo) { Entry::Repository.new(system_context) }
  let(:annotation_repo) { Annotation::Repository.new(system_context) }

  let!(:project_id) do
    project_repo.create(
      name: "Test Project",
      description: "A test project",
      created_by_email: "user@example.com",
      organization_id: 1,
    )
  end

  let!(:dataset_id) do
    dataset_repo.create(
      modality: "image_labeling",
      labels: ["cat", "dog"],
      labeling_configuration: { "width" => 100, "height" => 100 },
      workflow_configuration: {},
      project_id:
    )
  end

  let!(:entry_id) do
    entry_repo.create(
      priority: 1,
      wf_step: "start",
      status: "pending",
      assigned_to_id: 1,
      project_id:,
      dataset_id:
    )
  end

  def create_annotation(overrides = {})
    annotation_repo.create(
      {
        project_id:,
        dataset_id:,
        entry_id:,
        shape_type: "bounding-box",
        shape_args: { x: 10, y: 20, width: 30, height: 40 },
        category: "cat",
        properties: { label: "cat" },
        created_by_email: "user@example.com"
      }.merge(overrides)
    )
  end

  describe "annotation version" do
    it "creates annotations at version 1 and never lets a client-supplied version through" do
      annotation_id = create_annotation(version: 7)

      row = subject.client { |db| db[:annotations].where(id: annotation_id).first }
      expect(row[:version]).to eq(1)
    end
  end

  describe "scoped visibility" do
    it "hides all history for a context that cannot read annotations" do
      nobody = described_class.new(Verse::Auth::Context.new([]))

      expect { nobody.scoped(:read).first }.to raise_error(Verse::Error::Unauthorized)
    end

    it "exposes history only through the annotation read scope" do
      annotation_id = create_annotation

      subject.client do |db|
        db[:annotation_changes].insert(
          id: UUIDv7.generate,
          annotation_id:,
          entry_id:,
          project_id:,
          op: "updated",
          version: 2,
          changes: Sequel.pg_jsonb([["~", "shape_args.x", nil, 1]]),
          changed_at: Time.now.utc
        )
      end

      admin = Verse::Spec.users.fetch(:admin)
      admin_repo = described_class.new(
        Verse::Auth::Context.from_role(
          admin[:role],
          custom_scopes: admin[:scopes],
          metadata: admin[:user_data]
        )
      )

      expect(admin_repo.index({ annotation_id: })).not_to be_empty
    end

    it "raises Unauthorized for any action other than read" do
      expect { subject.scoped(:update).first }.to raise_error(Verse::Error::Unauthorized)
    end
  end

  describe "label_config_versions" do
    let(:system_changes) { described_class.new(system_context) }

    def insert_change(annotation_id, changes)
      id = UUIDv7.generate
      subject.client do |db|
        db[:annotation_changes].insert(
          id:,
          annotation_id:,
          entry_id:,
          project_id:,
          op: "updated",
          version: 2,
          changes: Sequel.pg_jsonb(changes),
          changed_at: Time.now.utc
        )
      end
      id
    end

    it "resolves a label_config_version_id change to the versions' numbers, owners and template names" do
      template_id = LabelConfigTemplate::Repository.new(system_context).create(
        organization_id: 1,
        name: "Vehicles",
        modality: "image_labeling",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      template_version_id = LabelConfigVersion::Service.new(system_context).create_template_version(
        template_id, { "tool" => { "values" => [], "properties" => [] } }
      )
      dataset_version_id = dataset_repo.find!(dataset_id).label_config_version_id

      change_id = insert_change(
        create_annotation,
        [["~", "label_config_version_id", dataset_version_id, template_version_id]]
      )

      labels = system_changes.find!(change_id).label_config_versions
      expect(labels[template_version_id]).to eq(
        "version" => 1, "owner" => "template", "template_name" => "Vehicles"
      )
      expect(labels[dataset_version_id]).to eq(
        "version" => 1, "owner" => "dataset", "template_name" => nil
      )
    end

    it "leaves out a version that no longer exists" do
      change_id = insert_change(create_annotation, [["~", "label_config_version_id", nil, UUIDv7.generate]])

      expect(system_changes.find!(change_id).label_config_versions).to eq({})
    end

    it "resolves every record of a page" do
      dataset_version_id = dataset_repo.find!(dataset_id).label_config_version_id
      first = insert_change(create_annotation, [["~", "label_config_version_id", nil, dataset_version_id]])
      second = insert_change(create_annotation, [["~", "label_config_version_id", nil, dataset_version_id]])

      records = system_changes.index({ id__in: [first, second] })
      expect(records.map { |record| record.label_config_versions.keys }).to all(eq([dataset_version_id]))
    end
  end
end

# frozen_string_literal: true

require "spec_helper"

RSpec.describe Log::Service, database: true do
  let(:auth_context) { Verse::Auth::Context[:system] }
  subject { described_class.new(auth_context) }

  let(:repo) { Log::Repository.new(auth_context) }

  let(:actor_account_id) { 1 }
  let(:actor_account_email) { "admin@example.com" }
  let(:actor_account_role_name) { "admin" }
  let(:action) { "created" }
  let(:attributes) do
    {
      action: action,
      actor_account_id: actor_account_id,
      actor_account_email: actor_account_email,
      actor_account_role_name: actor_account_role_name,
      event_timestamp: Time.now,
    }
  end

  describe "#create" do
    it "creates an audit log for organization record" do
      # attributes preparation
      resource_service = "iam"
      resource_type = "organizations"
      resource_id = "1"
      organization_id = resource_id
      attributes.merge!(
        resource_service:,
        resource_type:,
        resource_id:,
        organization_id:,
      )

      log = subject.create(attributes)

      expect(log.action).to eq action
      expect(log.actor_account_id).to eq actor_account_id
      expect(log.actor_account_email).to eq actor_account_email
      expect(log.resource_service).to eq "iam"
      expect(log.resource_type).to eq "organizations"
      expect(log.resource_id).to eq resource_id
      expect(log.organization_id).to eq resource_id.to_i
      expect(log.project_id).to be_nil
      expect(log.dataset_id).to be_nil
      expect(log.entry_id).to be_nil
    end

    it "creates an audit log for project record" do
      # attributes preparation
      resource_service = "dataset"
      resource_type = "projects"
      resource_id = UUIDv7.generate
      organization_id = 1
      project_id = resource_id
      attributes.merge!(
        resource_service:,
        resource_type:,
        resource_id:,
        organization_id:,
        project_id:,
      )

      log = subject.create(attributes)

      expect(log.action).to eq action
      expect(log.actor_account_id).to eq actor_account_id
      expect(log.actor_account_email).to eq actor_account_email
      expect(log.resource_service).to eq "dataset"
      expect(log.resource_type).to eq "projects"
      expect(log.resource_id).to eq resource_id
      expect(log.organization_id).to eq organization_id
      expect(log.project_id).to eq resource_id
      expect(log.dataset_id).to be_nil
      expect(log.entry_id).to be_nil
    end

    it "creates an audit log for dataset record" do
      # attributes preparation
      resource_service = "dataset"
      resource_type = "datasets"
      resource_id = UUIDv7.generate
      organization_id = 1
      project_id = UUIDv7.generate
      dataset_id = resource_id
      attributes.merge!(
        resource_service:,
        resource_type:,
        resource_id:,
        organization_id:,
        project_id:,
        dataset_id:,
      )

      log = subject.create(attributes)

      expect(log.action).to eq action
      expect(log.actor_account_id).to eq actor_account_id
      expect(log.actor_account_email).to eq actor_account_email
      expect(log.resource_service).to eq "dataset"
      expect(log.resource_type).to eq "datasets"
      expect(log.resource_id).to eq resource_id
      expect(log.organization_id).to eq organization_id
      expect(log.project_id).to eq project_id
      expect(log.dataset_id).to eq resource_id
      expect(log.entry_id).to be_nil
    end

    it "creates an audit log for entry record" do
      # attributes preparation
      resource_service = "dataset"
      resource_type = "entries"
      resource_id = UUIDv7.generate
      organization_id = 1
      project_id = UUIDv7.generate
      dataset_id = UUIDv7.generate
      entry_id = resource_id
      attributes.merge!(
        resource_service:,
        resource_type:,
        resource_id:,
        organization_id:,
        project_id:,
        dataset_id:,
        entry_id:,
      )

      log = subject.create(attributes)

      expect(log.action).to eq action
      expect(log.actor_account_id).to eq actor_account_id
      expect(log.actor_account_email).to eq actor_account_email
      expect(log.resource_service).to eq "dataset"
      expect(log.resource_type).to eq "entries"
      expect(log.resource_id).to eq resource_id
      expect(log.organization_id).to eq organization_id
      expect(log.project_id).to eq project_id
      expect(log.dataset_id).to eq dataset_id
      expect(log.entry_id).to eq resource_id
    end
  end

  describe "#show" do
    before do
      @resource_service = "dataset"
      @resource_type = "datasets"
      @resource_id = UUIDv7.generate
      @organization_id = 1
      @project_id = UUIDv7.generate
      @dataset_id = @resource_id
      attributes.merge!(
        resource_service: @resource_service,
        resource_type: @resource_type,
        resource_id: @resource_id,
        organization_id: @organization_id,
        project_id: @project_id,
        dataset_id: @resource_id,
      )

      @log1 = subject.create(attributes)
    end

    it "show an audit log" do
      log = subject.show(@log1.id)

      expect(log.action).to eq action
      expect(log.actor_account_id).to eq actor_account_id
      expect(log.actor_account_email).to eq actor_account_email
      expect(log.resource_service).to eq @resource_service
      expect(log.resource_type).to eq @resource_type
      expect(log.resource_id).to eq @resource_id
      expect(log.organization_id).to eq @organization_id
      expect(log.project_id).to eq @project_id
      expect(log.dataset_id).to eq @resource_id
      expect(log.entry_id).to be_nil
    end
  end

  describe "#index" do
    before do
      @resource_service = "dataset"
      @resource_type = "datasets"
      @resource_id = UUIDv7.generate
      @organization_id = 1
      @project_id = UUIDv7.generate
      @dataset_id = @resource_id
      attributes.merge!(
        resource_service: @resource_service,
        resource_type: @resource_type,
        resource_id: @resource_id,
        organization_id: @organization_id,
        project_id: @project_id,
        dataset_id: @resource_id,
      )

      subject.create(attributes)
      subject.create(attributes)
    end

    it "list audit logs" do
      logs = subject.index({})

      expect(logs.size).to eq 2
    end
  end

  describe "#create_or_increment_annotation_update" do
    let(:annotation_id) { UUIDv7.generate }
    let(:project_id) { UUIDv7.generate }
    let(:dataset_id) { UUIDv7.generate }
    let(:entry_id) { UUIDv7.generate }
    let(:now) { Time.now }
    let(:base_attrs) do
      {
        action: "updated",
        resource_service: "dataset",
        resource_type: "annotations",
        resource_id: annotation_id,
        actor_account_id: 1,
        actor_account_email: "test@example.com",
        actor_account_role_name: "annotator",
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        event_timestamp: now
      }
    end

    it "creates first row with update_count: 1" do
      log = nil
      expect {
        log = subject.create_or_increment_annotation_update(base_attrs)
      }.to change { subject.index({ resource_type__in: ["annotations"] }).size }.by(1)

      expect(log.update_count).to eq(1)
      expect(log.resource_id).to eq(annotation_id)
      expect(log.action).to eq("updated")
      expect(log.resource_type).to eq("annotations")
    end

    it "increments update_count on second call in same window" do
      subject.create_or_increment_annotation_update(base_attrs)
      log = subject.create_or_increment_annotation_update(base_attrs)

      expect(log.update_count).to eq(2)
    end

    it "creates separate row for different 5-minute window" do
      subject.create_or_increment_annotation_update(base_attrs)

      later_attrs = base_attrs.merge(
        event_timestamp: base_attrs[:event_timestamp] + 301
      )
      log = subject.create_or_increment_annotation_update(later_attrs)

      # Previous row still has count 1
      expect(log.update_count).to eq(1)
      expect(subject.index({ resource_type__in: ["annotations"] }).size).to eq(2)
    end

    it "creates separate row for different actor" do
      subject.create_or_increment_annotation_update(base_attrs)

      other_attrs = base_attrs.merge(actor_account_id: 2)
      log = subject.create_or_increment_annotation_update(other_attrs)

      expect(log.update_count).to eq(1)
      expect(subject.index({ resource_type__in: ["annotations"] }).size).to eq(2)
    end

    it "creates separate row for different annotation" do
      subject.create_or_increment_annotation_update(base_attrs)

      other_attrs = base_attrs.merge(resource_id: UUIDv7.generate)
      log = subject.create_or_increment_annotation_update(other_attrs)

      expect(log.update_count).to eq(1)
      expect(subject.index({ resource_type__in: ["annotations"] }).size).to eq(2)
    end
  end
end

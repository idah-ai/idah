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

      # A log without project_id (e.g. login event)
      subject.create(
        attributes.merge(
          resource_service: "iam",
          resource_type: "accounts",
          resource_id: "1",
          action: "logged_in",
          project_id: nil,
          dataset_id: nil
        )
      )
    end

    it "list audit logs" do
      logs = subject.index({})

      expect(logs.size).to eq 3
    end

    it "filters by project_id__null=true" do
      rows = subject.index({ project_id__null: true })
      expect(rows.size).to eq(1)
      expect(rows.first.project_id).to be_nil
    end

    it "filters by project_id__null=false" do
      rows = subject.index({ project_id__null: false })
      expect(rows.size).to eq(2)
      rows.each { |r| expect(r.project_id).not_to be_nil }
    end

    it "combines project_id__null=true with project_id__in to include both specific and null project_ids" do
      rows = subject.index({ project_id__in: [@project_id], project_id__null: true })
      # 2 with matching project_id + 1 with null project_id
      expect(rows.size).to eq(3)
    end

    it "combines project_id__null=false with project_id__in to narrow to only matching project_ids" do
      rows = subject.index({ project_id__in: [@project_id], project_id__null: false })
      # 2 with matching project_id, no nulls
      expect(rows.size).to eq(2)
      rows.each { |r| expect(r.project_id).not_to be_nil }
    end

    it "filters by event__in with a single pair" do
      rows = subject.index({ event__in: ["datasets:created"] })
      expect(rows.size).to eq(2)
      rows.each do |r|
        expect(r.resource_type).to eq("datasets")
        expect(r.action).to eq("created")
      end
    end

    it "filters by event__in with multiple pairs" do
      rows = subject.index({ event__in: ["datasets:created", "accounts:logged_in"] })
      expect(rows.size).to eq(3)
    end

    it "returns empty result when no events match" do
      rows = subject.index({ event__in: ["projects:deleted"] })
      expect(rows).to be_empty
    end

    it "combines event__in with other filters" do
      rows = subject.index({ event__in: ["datasets:created"], project_id__null: false })
      expect(rows.size).to eq(2)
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

    it "starts a fresh row after a delete+restore cycle in the same window" do
      # First session: 2 updates
      subject.create_or_increment_annotation_update(base_attrs)
      log2 = subject.create_or_increment_annotation_update(base_attrs)
      expect(log2.update_count).to eq(2)

      # Simulate a delete event
      delete_attrs = base_attrs.merge(
        action: "deleted",
        event_timestamp: base_attrs[:event_timestamp] + 120
      )
      subject.create(delete_attrs)

      # Simulate a restore event
      restore_attrs = base_attrs.merge(
        action: "restored",
        event_timestamp: base_attrs[:event_timestamp] + 150
      )
      subject.create(restore_attrs)

      # New update after restore — should start fresh, not increment the old row
      log3 = subject.create_or_increment_annotation_update(base_attrs)

      expect(log3.update_count).to eq(1)
      expect(log3.id).not_to eq(log2.id)

      # Should have 2 "updated" rows (pre-delete + post-restore)
      rows = subject.index({ resource_type__in: ["annotations"], action__in: ["updated"] })
      expect(rows.size).to eq(2)
    end

    it "multiple updates after restore increment the same fresh row (ORDER BY fix)" do
      # Pre-delete: 2 updates at now
      subject.create_or_increment_annotation_update(base_attrs)
      subject.create_or_increment_annotation_update(base_attrs)

      # Set the pre-delete row's updated_at to a time WITHIN the same window
      # (10s before now) so the disruption check works: delete/restore events
      # at (now - 5s) have event_timestamp > updated_at (now - 10s).
      repo.client do |db|
        db[:logs].where(
          resource_type: "annotations",
          resource_id: base_attrs[:resource_id]
        ).update(updated_at: base_attrs[:event_timestamp] - 10)
      end

      # Delete + restore at (now - 5s) — within same window, after updated_at
      subject.create(
        base_attrs.merge(
          action: "deleted",
          event_timestamp: base_attrs[:event_timestamp] - 5
        )
      )
      subject.create(
        base_attrs.merge(
          action: "restored",
          event_timestamp: base_attrs[:event_timestamp] - 5
        )
      )

      # Post-restore: 3 updates at now — fresh row has updated_at = NOW()
      # which is > the delete/restore event_timestamp (now - 5s),
      # so the disruption check correctly returns false.
      subject.create_or_increment_annotation_update(base_attrs)
      subject.create_or_increment_annotation_update(base_attrs)
      log = subject.create_or_increment_annotation_update(base_attrs)

      expect(log.update_count).to eq(3)

      # 2 updated rows total (pre-delete + post-restore)
      rows = subject.index({ resource_type__in: ["annotations"], action__in: ["updated"] })
      expect(rows.size).to eq(2)
    end

    it "does not start fresh row when delete happened before the existing row" do
      # Delete happened first (older than the window)
      old_delete = base_attrs.merge(
        action: "deleted",
        event_timestamp: base_attrs[:event_timestamp] - 360
      )
      subject.create(old_delete)

      # Then restore
      old_restore = base_attrs.merge(
        action: "restored",
        event_timestamp: base_attrs[:event_timestamp] - 300
      )
      subject.create(old_restore)

      # Updates after restore
      log1 = subject.create_or_increment_annotation_update(base_attrs)
      expect(log1.update_count).to eq(1)

      # Second update should increment (no disruption since row creation)
      log2 = subject.create_or_increment_annotation_update(base_attrs)
      expect(log2.update_count).to eq(2)
    end

    describe "event_timestamp filter" do
      # The repository rounds event_timestamp down to the nearest 5 minutes
      # for aggregated rows. Use a generous window that covers the rounding.
      let(:window_gte) { base_attrs[:event_timestamp] - 300 }
      let(:window_lte) { base_attrs[:event_timestamp] + 299 }

      it "returns both pre-delete and post-restore rows when filtering by the window" do
        # Pre-delete session: 2 updates
        subject.create_or_increment_annotation_update(base_attrs)
        subject.create_or_increment_annotation_update(base_attrs)

        # Delete + restore
        subject.create(
          base_attrs.merge(
            action: "deleted",
            event_timestamp: base_attrs[:event_timestamp] + 60
          )
        )
        subject.create(
          base_attrs.merge(
            action: "restored",
            event_timestamp: base_attrs[:event_timestamp] + 120
          )
        )

        # Post-restore session: 1 update (fresh row)
        subject.create_or_increment_annotation_update(base_attrs)

        # Filter by the 5-minute window (generous range to cover rounding)
        rows = subject.index(
          {
            resource_type__in: ["annotations"],
            action__in: ["updated"],
            event_timestamp__gte: window_gte,
            event_timestamp__lte: window_lte
          }
        )

        # Both pre-delete and post-restore rows should be returned
        expect(rows.size).to eq(2)
        counts = rows.map(&:update_count).sort
        expect(counts).to eq([1, 2])
      end

      it "excludes rows when filtering outside the window" do
        subject.create_or_increment_annotation_update(base_attrs)

        rows = subject.index(
          {
            event_timestamp__gte: base_attrs[:event_timestamp] + 300,
            event_timestamp__lte: base_attrs[:event_timestamp] + 600
          }
        )

        expect(rows).to be_empty
      end

      it "returns rows for individual events (delete/restore) at their exact timestamp" do
        subject.create(
          base_attrs.merge(
            action: "deleted",
            event_timestamp: base_attrs[:event_timestamp] + 60
          )
        )

        rows = subject.index(
          {
            action__in: ["deleted"],
            event_timestamp__gte: base_attrs[:event_timestamp] + 60,
            event_timestamp__lte: base_attrs[:event_timestamp] + 60
          }
        )

        expect(rows.size).to eq(1)
        expect(rows.first.action).to eq("deleted")
      end
    end
  end
end

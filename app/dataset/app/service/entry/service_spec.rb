# frozen_string_literal: true

require "spec_helper"

RSpec.describe Entry::Service, database: true do
  let(:auth_context) { Verse::Auth::Context[:system] }

  subject { described_class.new(auth_context) }

  let(:repo) { Entry::Repository.new(auth_context) }
  let(:project_repo) { Project::Repository.new(auth_context) }
  let(:dataset_repo) { Dataset::Repository.new(auth_context) }
  let(:project_member_repo) { ProjectMember::Repository.new(auth_context) }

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
      modality: "video",
      labels: ["cat", "dog"],
      labeling_configuration: { "width" => 100, "height" => 100 },
      workflow_configuration: {},
      project_id:
    )
  end

  describe "#summary" do
    it "counts through the existing repositories with the selected Project scope" do
      repo.create(project_id: project_id, dataset_id: dataset_id, status: "completed", wf_step: "done")
      expect(subject.summary(project_id: project_id, dataset_id: [dataset_id]))
        .to include(total: 1, completed: 1, review: 0, annotation: 0, reviewing: 0, annotating: 0)
    end
  end

  let(:attributes) do
    {
      priority: 1,
      resource: "http://example.com/video.mp4",
      name: "video.mp4",
      wf_step: "start",
      status: "pending",
      assigned_to_id: 1,
      dataset_id:
    }
  end

  let(:entry) do
    record = deserialize(
      {
        data: {
          type: "dataset:entries",
          attributes:,
          relationships: {
            dataset: {
              data: {
                type: "dataset:datasets",
                id: dataset_id
              }
            }
          }
        }
      }
    )
    subject.create(record)
  end

  describe "#select_next", as: :admin do
    let(:claim_service) { described_class.new(current_auth_context) }
    let(:create_candidate) do
      lambda do |attrs|
        repo.no_event do
          repo.create(attributes.merge(project_id: project_id, resource: UUIDv7.generate).merge(attrs))
        end
      end
    end

    it "claims self-assigned work before unassigned work and reuses service select" do
      create_candidate.call(assigned_to_id: nil, delivery_date: Date.today)
      id = create_candidate.call(assigned_to_id: 1, delivery_date: Date.today + 10)
      expect(claim_service).to receive(:select).with(id).and_call_original
      result = claim_service.select_next(dataset_id: dataset_id, wf_step: "start")
      expect(result.id).to eq(id)
      expect(result.assigned_to_id).to eq(1)
      expect(result.assigned_to_email).to eq("admin@example.com")
      expect(result.status).to eq("in_progress")
      expect(dataset_repo.find!(dataset_id).status).to eq("in_progress")
    end

    it "orders eligible work by fallback date, priority, creation and ID" do
      dataset_repo.update!(dataset_id, { delivery_date: Date.today })
      create_candidate.call(assigned_to_id: nil, delivery_date: Date.today + 10, priority: -2)
      create_candidate.call(assigned_to_id: nil, delivery_date: nil, priority: 0)
      create_candidate.call(assigned_to_id: nil, delivery_date: nil, priority: -1, created_at: Time.now)
      ids = [UUIDv7.generate, UUIDv7.generate].reverse
      ids.each do |id|
        create_candidate.call(id: id, assigned_to_id: nil, delivery_date: nil, priority: -1, created_at: Time.now - 100)
      end
      # Use the exact same timestamp to exercise the ID tie-breaker.
      time = Time.now - 200
      ids.each { |id| repo.update!(id, { created_at: time }) }
      result = claim_service.select_next(dataset_id: dataset_id, wf_step: "start")
      expect(result.id).to eq(ids.min)
      expect(result.delivery_date).to be_nil
    end

    it "excludes other assignees, wrong workflow and unclaimable unassigned work" do
      create_candidate.call(assigned_to_id: 2)
      create_candidate.call(assigned_to_id: nil, wf_step: "review")
      create_candidate.call(assigned_to_id: nil, status: "processing")
      expect(claim_service.select_next(dataset_id: dataset_id, wf_step: "start")).to be_nil
    end

    it "keeps owners out of other assignees' work", as: :project_owner do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id,
        account_id: 3,
        email: "project_owner@example.com",
        role: "project_owner",
        invited_by_id: 1
      )
      create_candidate.call(assigned_to_id: 4, delivery_date: Date.today)
      id = create_candidate.call(assigned_to_id: nil, delivery_date: Date.today + 1)
      expect(claim_service.select_next(dataset_id: dataset_id, wf_step: "start").id).to eq(id)
    end

    it "does not allow annotators to claim unassigned work", as: :annotator do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id, account_id: 4, email: "annotator@example.com", role: "annotator", invited_by_id: 1
      )
      create_candidate.call(assigned_to_id: 4, wf_step: "review")
      create_candidate.call(assigned_to_id: nil)
      expect(claim_service.select_next(dataset_id: dataset_id, wf_step: "start")).to be_nil
    end

    it "places entries without either date last" do
      create_candidate.call(assigned_to_id: nil, delivery_date: nil, priority: -2)
      id = create_candidate.call(assigned_to_id: nil, delivery_date: Date.today + 10, priority: 0)
      expect(claim_service.select_next(dataset_id: dataset_id, wf_step: "start").id).to eq(id)
    end

    it "respects reviewer scope and excludes their own submissions", as: :reviewer do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id, account_id: 5, email: "reviewer@example.com", role: "reviewer", invited_by_id: 1
      )
      create_candidate.call(assigned_to_id: nil, wf_step: "review", submitted_by_id: 5)
      id = create_candidate.call(assigned_to_id: nil, wf_step: "review", submitted_by_id: 4)
      result = claim_service.select_next(dataset_id: dataset_id, wf_step: "review")
      expect(result.id).to eq(id)
      expect(result.assigned_to_id).to eq(5)
    end
    it "does not bypass Dataset scope for disabled members", as: :reviewer do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id,
        account_id: 5,
        email: "reviewer@example.com",
        role: "reviewer",
        invited_by_id: 1,
        disabled_at: Time.now
      )
      create_candidate.call(assigned_to_id: nil, wf_step: "review", submitted_by_id: 4)
      expect { claim_service.select_next(dataset_id: dataset_id, wf_step: "review") }
        .to raise_error(Verse::Error::RecordNotFound)
    end
  end

  describe "#select", as: :admin do
    let(:claim_service) { described_class.new(current_auth_context) }
    let(:entry_time_slot_repo) { EntryTimeSlot::Repository.new(auth_context) }

    before do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id,
        account_id: 1,
        email: "admin@example.com",
        role: "project_owner",
        invited_by_id: 1
      )
    end

    it "creates a time-tracking slot for the assignee" do
      entry_id = repo.create(
        priority: 1,
        wf_step: "annotate",
        status: "in_progress",
        assigned_to_id: 1,
        project_id:,
        dataset_id:
      )

      expect { claim_service.select(entry_id) }
        .to change { entry_time_slot_repo.table.where(entry_id:, account_id: 1).count }
        .by(1)
    end
  end

  describe "delivery dates" do
    before do
      # Keep media-processing events out of date contract tests.
      allow(subject.entries).to receive(:create).and_wrap_original do |method, attrs|
        subject.entries.no_event { method.call(attrs) }
      end
    end

    it "rejects an explicitly selected past date on creation" do
      attributes[:delivery_date] = Date.today - 1
      expect { entry }.to raise_error(Verse::Error::ValidationFailed)
    end

    it "rejects a changed past date without persisting unrelated fields" do
      created = entry
      record = deserialize(
        data: { type: Resource::Dataset::Entries, id: created.id,
                attributes: { name: "must not persist", delivery_date: Date.today - 1 } }
      )
      expect { subject.update(record) }.to raise_error(Verse::Error::ValidationFailed)
      expect(repo.find!(created.id).name).to eq(created.name)
    end

    it "allows an unchanged past date and unrelated updates" do
      dataset_repo.update!(dataset_id, { delivery_date: Date.today - 10 })
      created = entry
      record = deserialize(
        data: { type: Resource::Dataset::Entries, id: created.id,
                attributes: { name: "renamed", delivery_date: created.delivery_date } }
      )
      expect(subject.update(record).name).to eq("renamed")
    end

    it "accepts today using the server date" do
      attributes[:delivery_date] = Date.today
      expect(entry.delivery_date).to eq(Date.today)
    end

    it "sorts displayed Delivery Dates in both directions before pagination without changing stored dates" do
      expect(subject.entries).to receive(:index_by_delivery_date).at_least(:once).and_call_original
      dataset_repo.update!(dataset_id, { delivery_date: Date.today + 1 })
      ids = [Date.today, Date.today + 2, nil].map do |date|
        repo.no_event do
          repo.create(attributes.merge(delivery_date: date, project_id: project_id, resource: UUIDv7.generate))
        end
      end
      result = subject.index(
        { dataset_id: dataset_id },
        sort: ["delivery_date"],
        included: [:dataset],
        query_count: true
      )
      expect(result.map(&:id)).to eq([ids[0], ids[2], ids[1]])
      expect(result.first.dataset.delivery_date).to eq(Date.today + 1)
      result = subject.index({ dataset_id: dataset_id }, sort: "-delivery_date")
      expect(result.map(&:id)).to eq([ids[1], ids[2], ids[0]])
      page = subject.index({ dataset_id: dataset_id }, sort: ["delivery_date"], page: 2, items_per_page: 1)
      expect(page.map(&:id)).to eq([ids[2]])
      expect(repo.find!(ids[2]).delivery_date).to be_nil
      dataset_repo.update!(dataset_id, { delivery_date: nil })
      expect(subject.index({ dataset_id: dataset_id }, sort: ["-delivery_date"]).last.id).to eq(ids[2])
    end

    it "uses ID to keep tied Delivery Date pages stable in both directions" do
      date = Date.today + 1
      dataset_repo.update!(dataset_id, { delivery_date: date })
      ids = Array.new(5) { UUIDv7.generate }.reverse
      ids.each_with_index do |id, i|
        repo.no_event do
          repo.create(
            attributes.merge(
              id: id,
              delivery_date: i.even? ? nil : date,
              project_id: project_id,
              resource: UUIDv7.generate
            )
          )
        end
      end
      ["delivery_date", "-delivery_date"].each do |sort|
        expected = sort.start_with?("-") ? ids.sort.reverse : ids.sort
        pages = (1..3).flat_map do |page|
          subject.index({ dataset_id: dataset_id }, sort: [sort], page: page, items_per_page: 2).map(&:id)
        end
        expect(pages).to eq(expected)
        expect(pages.uniq.length).to eq(ids.length)
      end
    end

    it "filters by displayed dates with inclusive bounds before pagination" do
      dataset_repo.update!(dataset_id, { delivery_date: Date.new(2026, 11, 5) })
      ids = [nil, Date.new(2026, 11, 1), Date.new(2026, 11, 10), Date.new(2026, 11, 20)].map do |date|
        repo.no_event do
          repo.create(attributes.merge(delivery_date: date, project_id: project_id, resource: UUIDv7.generate))
        end
      end
      filters = { dataset_id: dataset_id, delivery_date__gte: "2026-11-01", delivery_date__lte: "2026-11-10" }
      expect(subject.index(filters).map(&:id)).to match_array(ids.first(3))
      timestamp_filters = filters.merge(
        delivery_date__gte: "2026-11-01 00:00:00", delivery_date__lte: "2026-11-10 23:59:59"
      )
      expect(subject.index(timestamp_filters).map(&:id)).to match_array(ids.first(3))
      page = subject.index(filters, sort: ["delivery_date"], page: 2, items_per_page: 1)
      expect(page.map(&:id)).to eq([ids[0]])
      expect(repo.find!(ids[0]).delivery_date).to be_nil
      expect(subject.index({ dataset_id: dataset_id, delivery_date__gte: "2026-11-05" }).map(&:id))
        .to match_array([ids[0], ids[2], ids[3]])
      expect(subject.index({ dataset_id: dataset_id, delivery_date__lte: "2026-11-05" }).map(&:id))
        .to match_array([ids[0], ids[1]])
      dataset_repo.update!(dataset_id, { delivery_date: nil })
      expect(subject.index(filters).map(&:id)).to match_array([ids[1], ids[2]])
    end

    it "keeps non-date list sorting on the framework path" do
      expect(subject.entries).not_to receive(:index_by_delivery_date)
      ids = [1, -2].map do |priority|
        repo.no_event do
          repo.create(attributes.merge(priority: priority, project_id: project_id, resource: UUIDv7.generate))
        end
      end
      expect(subject.index({ dataset_id: dataset_id }, sort: ["priority"]).map(&:id)).to eq(ids.reverse)
      expect(subject.index({ dataset_id: dataset_id }, sort: ["-priority"]).map(&:id)).to eq(ids)
    end

    it "copies the Dataset date only when omitted, including a past date" do
      date = Date.today - 10
      dataset_repo.update!(dataset_id, { delivery_date: date })
      expect(entry.delivery_date).to eq(date)
    end

    context "with explicit null" do
      let(:attributes) { super().merge(delivery_date: nil) }

      it "does not replace null with the Dataset date" do
        dataset_repo.update!(dataset_id, { delivery_date: Date.today + 10 })
        expect(entry.delivery_date).to be_nil
      end
    end

    context "with an explicit future date" do
      let(:attributes) { super().merge(delivery_date: Date.today + 20) }

      it "allows a date later than the Dataset deadline" do
        dataset_repo.update!(dataset_id, { delivery_date: Date.today + 1 })
        expect(entry.delivery_date).to eq(Date.today + 20)
      end
    end

    it "keeps existing dates independent after Dataset changes" do
      date = Date.today + 10
      dataset_repo.update!(dataset_id, { delivery_date: date })
      created = entry
      Dataset::Service.new(auth_context).update(
        deserialize(
          data: { type: Resource::Dataset::Datasets, id: dataset_id,
                  attributes: { delivery_date: Date.today + 1 } }
        )
      )
      expect(repo.find!(created.id).delivery_date).to eq(date)
    end

    it "clears a deadline without restoring the Dataset date" do
      dataset_repo.update!(dataset_id, { delivery_date: Date.today + 10 })
      created = entry
      result = subject.update(
        deserialize(
          data: { type: Resource::Dataset::Entries, id: created.id,
                  attributes: { delivery_date: nil } }
        )
      )
      expect(result.delivery_date).to be_nil
    end

    it "leaves a null deadline unchanged on unrelated updates" do
      created = entry
      dataset_repo.update!(dataset_id, { delivery_date: Date.today + 10 })
      result = subject.update(
        deserialize(
          data: { type: Resource::Dataset::Entries, id: created.id,
                  attributes: { name: "renamed" } }
        )
      )
      expect(result.delivery_date).to be_nil
    end
  end

  describe "#create" do
    context "when job_id is not provided" do
      before do
        body = {
          data: {
            resource: "http://example.com/video.mp4",
            name: "video.mp4",
            sizes: ["240p", "360p", "480p", "720p", "1080p", "1440p", "2160p"],
            generate_frames: false,
            generate_thumbnail: true,
            generate_frame_format: "avif",
            generate_frame_framerate: 6,
            streaming_time_per_segment: 10
          }
        }.to_json

        stub_request(:post, "https://idah.example.com//api/v1/media/videos/process").
          with(
            headers: {
              "Accept" => "*/*",
              "Accept-Encoding" => "gzip;q=1.0,deflate;q=0.6,identity;q=0.3",
              "Host" => "idah.example.com",
              "User-Agent" => "Ruby"
            }
          ).to_return(status: 200, body:, headers: {})

        allow(subject.entries).to receive(:after_commit).and_yield
      end

      it "creates an entry with status pending until job is completed" do
        entry_record = deserialize(
          {
            data: {
              type: "dataset:entries",
              attributes: {
                name: "video.mp4",
                resource: "http://example.com/video.mp4",
                status: "pending"
              },
              relationships: {
                dataset: {
                  data: {
                    type: "dataset:datasets",
                    id: dataset_id
                  }
                }
              }
            }
          }
        )
        result = subject.create(entry_record)
        expect(result.status).to eq("pending")
        expect(result.project_id).to eq(project_id)
        expect(result.dataset_id).to eq(dataset_id)
      end
    end

    context "when job_id is provided" do
      let(:job_id) { UUIDv7.generate }
      let(:entry_record) do
        deserialize(
          {
            data: {
              type: "dataset:entries",
              attributes: attributes.merge(job_id: job_id),
              relationships: {
                dataset: {
                  data: {
                    type: "dataset:datasets",
                    id: dataset_id
                  }
                }
              }
            }
          }
        )
      end

      context "when the job is done" do
        before do
          body = {
            data: {
              id: job_id,
              type: "media:jobs",
              attributes: {
                status: "completed"
              }
            }
          }.to_json

          stub_request(:get, "https://idah.example.com//api/v1/media/jobs/123").
            with(
              headers: {
                "Accept" => "*/*",
                "Accept-Encoding" => "gzip;q=1.0,deflate;q=0.6,identity;q=0.3",
                "Host" => "idah.example.com",
                "User-Agent" => "Ruby"
              }
            ).to_return(status: 200, body:, headers: {})

          allow(subject.entries).to receive(:after_commit).and_yield
        end
      end

      context "when the job is not done" do
        before do
          stub_request(:get, "http://localhost:3001/jobs/#{job_id}").
            to_return(status: 200,
                      body: {
                        data: {
                          id: job_id,
                          type: "media:jobs",
                          attributes: { status: "running" }
                        }
                      }.to_json,
                      headers: { "Content-Type" => "application/json" })
        end

        it "creates an entry with status pending" do
          result = subject.create(entry_record)
          expect(result.status).to eq("pending")
        end
      end
    end
  end

  describe "#complete_entry_processing" do
    let(:job_id) { UUIDv7.generate }

    before do
      repo.create({ project_id:, dataset_id:, job_id:, status: "processing", wf_step: "start" })
    end

    it "advances wf_step from start to annotate via workflow submit" do
      subject.complete_entry_processing(job_id)

      entries = repo.index({ job_id: job_id })
      expect(entries.map(&:wf_step)).to all(eq("annotate"))
    end

    it "sets status to pending when no one is assigned" do
      subject.complete_entry_processing(job_id)

      entries = repo.index({ job_id: job_id })
      expect(entries.map(&:status)).to all(eq("pending"))
    end
  end

  describe "#mark_entries_status_as" do
    let(:job_id) { UUIDv7.generate }
    let(:other_job_id) { UUIDv7.generate }

    before do
      repo.create({ project_id:, dataset_id:, job_id:, status: "processing" })
      repo.create({ project_id:, dataset_id:, job_id: other_job_id, status: "done" })
    end

    it "marks the entry with the given job_id as pending" do
      subject.mark_entries_status_as(job_id, "pending")

      entry = repo.index({ job_id: job_id }).first
      expect(entry.status).to eq("pending")

      other_entry = repo.index({ job_id: other_job_id }).first
      expect(other_entry.status).to eq("done")
    end

    it "marks the entry with the given job_id as errored" do
      subject.mark_entries_status_as(job_id, "errored")

      entry = repo.index({ job_id: job_id }).first
      expect(entry.status).to eq("errored")

      other_entry = repo.index({ job_id: other_job_id }).first
      expect(other_entry.status).to eq("done")
    end

    it "counts an errored processing entry in progress after a later entry completes" do
      subject.mark_entries_status_as(job_id, "errored")

      completed_entry_id = repo.create(
        { project_id:, dataset_id:, resource: "completed-after-error.mp4", status: "pending" }
      )
      repo.update!(completed_entry_id, { status: "completed" })
      dataset_repo.update_progress!(dataset_id)

      dataset = dataset_repo.find!(dataset_id)
      expect(dataset.entries_completed_count).to eq(1)
      expect(dataset.progress).to eq(1.0 / 3)
    end
  end

  describe "#index" do
    before do
      # Create first entry
      entry

      # Create second entry
      record = deserialize(
        {
          data: {
            type: "dataset:entries",
            attributes: attributes.merge(priority: 2, resource: "http://example.com/video2.mp4"),
            relationships: {
              dataset: {
                data: {
                  type: "dataset:datasets",
                  id: dataset_id
                }
              }
            }
          }
        }
      )
      subject.create(record)
    end

    it "returns all entries when no filter is provided" do
      result = subject.index

      expect(result.count).to eq(2)
    end

    it "filters entries by dataset_id" do
      result = subject.index({ dataset_id: dataset_id })
      expect(result.all? { |e| e.dataset_id == dataset_id }).to be true
    end
  end

  describe "#show" do
    it "shows an entry" do
      found_entry = subject.show(entry.id)
      expect(found_entry.id).to eq(entry.id)
    end

    it "raises error when entry not found" do
      expect { subject.show(UUIDv7.generate) }.to raise_error(Verse::Error::NotFound)
    end
  end

  describe "#update" do
    it "updates an entry status and clears its previous completion timestamp" do
      repo.update!(entry.id, { status: "completed", wf_step: "done" })
      expect(repo.find!(entry.id).completed_at).to be_a(Time)
      record = deserialize(
        {
          data: {
            type: "entries",
            id: entry.id,
            attributes: {
              status: "in_progress",
            }
          }
        }
      )

      subject.update(record)

      updated_entry = repo.find!(entry.id)
      expect(updated_entry.status).to eq("in_progress")
      expect(updated_entry.completed_at).to be_nil
    end

    it "preserves completion when name, priority and delivery date are changed" do
      id = repo.create(project_id:, dataset_id:, status: "completed", wf_step: "done")
      completed_at = repo.find!(id).completed_at
      expect(completed_at).to be_a(Time)
      date = Date.today + 1
      record = deserialize(
        data: { type: Resource::Dataset::Entries, id:,
                attributes: { name: "Renamed", priority: 3, delivery_date: date } }
      )

      result = subject.update(record)

      expect(result.name).to eq("Renamed")
      expect(result.priority).to eq(3)
      expect(result.delivery_date).to eq(date)
      expect(result.status).to eq("completed")
      expect(result.completed_at).to eq(completed_at)
    end
  end

  describe "#assign_member" do
    it "assigns a member, sets status to in_progress and clears completion" do
      repo.update!(entry.id, { status: "completed", wf_step: "done" })
      expect(repo.find!(entry.id).completed_at).to be_a(Time)
      subject.assign_member(entry.id, 2)

      updated_entry = repo.find!(entry.id)
      expect(updated_entry.assigned_to_id).to eq(2)
      expect(updated_entry.status).to eq("in_progress")
      expect(updated_entry.completed_at).to be_nil
    end

    it "moves the dataset to in_progress" do
      subject.assign_member(entry.id, 2)

      expect(dataset_repo.find!(dataset_id).status).to eq("in_progress")
    end
  end

  describe "#unassign_member" do
    before do
      subject.assign_member(entry.id, 2)
    end

    it "clears the assigned member and completion timestamp and sets status to pending" do
      repo.update!(entry.id, { status: "completed", wf_step: "done" })
      expect(repo.find!(entry.id).completed_at).to be_a(Time)
      subject.unassign_member(entry.id)

      updated_entry = repo.find!(entry.id)
      expect(updated_entry.assigned_to_id).to be_nil
      expect(updated_entry.status).to eq("pending")
      expect(updated_entry.completed_at).to be_nil
    end

    it "moves the dataset back to pending when the last assignment is removed" do
      expect(dataset_repo.find!(dataset_id).status).to eq("in_progress")

      subject.unassign_member(entry.id)

      expect(dataset_repo.find!(dataset_id).status).to eq("pending")
    end
  end

  describe "assigned_to relation (project-scoped composite key)" do
    let(:project_member_repo) { ProjectMember::Repository.new(auth_context) }

    it "resolves assigned_to to the membership in the entry's own project" do
      project_member_repo.create(
        project_id:,
        account_id: 42,
        email: "member@example.com",
        role: "annotator",
        invited_by_id: 1
      )

      subject.assign_member(entry.id, 42)

      result = repo.find!(entry.id, included: [:assigned_to])
      expect(result.assigned_to).not_to be_nil
      expect(result.assigned_to.email).to eq("member@example.com")
    end

    it "does not resolve assigned_to to a membership in a different project" do
      other_project_id = project_repo.create(
        name: "Other Project",
        description: "Another project",
        created_by_email: "other@example.com",
        organization_id: 1
      )
      # Account 99 is a member of ANOTHER project only, not the entry's project.
      project_member_repo.create(
        project_id: other_project_id,
        account_id: 99,
        email: "stray@example.com",
        role: "annotator",
        invited_by_id: 1
      )

      subject.assign_member(entry.id, 99)

      result = repo.find!(entry.id, included: [:assigned_to])
      expect(result.assigned_to).to be_nil
    end
  end

  describe "#delete" do
    it "deletes an entry" do
      subject.delete(entry.id)
      expect { repo.find!(entry.id) }.to raise_error(Verse::Error::NotFound)
    end

    it "refreshes dataset progress after deleting an entry" do
      pending_entry_id = entry.id
      completed_entry_id = repo.create({ project_id:, dataset_id:, resource: "completed.mp4", status: "pending" })
      repo.update!(completed_entry_id, { status: "completed" })
      dataset_repo.update_progress!(dataset_id)

      expect(dataset_repo.find!(dataset_id).progress).to eq(0.5)

      subject.delete(pending_entry_id)

      dataset = dataset_repo.find!(dataset_id)
      expect(dataset.progress).to eq(1.0)
      expect(dataset.status).to eq("completed")
    end

    it "cannot delete an entry with in_progress or completed status" do
      updating_record = deserialize(
        {
          data: {
            type: "entries",
            id: entry.id,
            attributes: {
              status: "in_progress",
            }
          }
        }
      )
      subject.update(updating_record)

      expect {
        subject.delete(entry.id)
      }.to raise_error(
        Verse::Error::Unauthorized,
        "Unable to delete in progress or completed entry"
      )

      updating_record = deserialize(
        {
          data: {
            type: "entries",
            id: entry.id,
            attributes: {
              status: "completed",
            }
          }
        }
      )
      subject.update(updating_record)

      expect {
        subject.delete(entry.id)
      }.to raise_error(
        Verse::Error::Unauthorized,
        "Unable to delete in progress or completed entry"
      )
    end
  end

  describe "#submit" do
    let!(:test_entry) do
      repo.create(
        {
          project_id:,
          dataset_id:,
          resource: "test-video.mp4",
          status: "pending",
          wf_step: "start"
        }
      )
    end

    context "when transitioning from annotate to review" do
      before do
        repo.update!(test_entry, { wf_step: "annotate" })
        # Mock random to always trigger sampling
        allow_any_instance_of(Workflow::SimpleReviewAnnotationWorkflow).to receive(:rand).and_return(0.5)
      end

      it "transitions to review when should_sample? returns true" do
        # Set sample_rate to 1 to ensure sampling
        dataset_repo.update!(dataset_id, { workflow_configuration: { "sample_rate" => 1 } })

        result = subject.submit(test_entry)

        expect(result.wf_step).to eq("review")
        expect(result.status).to eq("pending")
        expect(result.completed_at).to be_nil
      end
    end

    context "when transitioning from annotate to done" do
      before do
        repo.update!(test_entry, { wf_step: "annotate" })
        # Mock random to not trigger sampling
        allow_any_instance_of(Workflow::SimpleReviewAnnotationWorkflow).to receive(:rand).and_return(0.5)
      end

      it "transitions to done when should_sample? returns false" do
        # Set sample_rate to 0 to ensure no sampling
        dataset_repo.update!(dataset_id, { workflow_configuration: { "sample_rate" => 0 } })

        result = subject.submit(test_entry)

        expect(result.wf_step).to eq("done")
        expect(result.status).to eq("completed")
        expect(result.completed_at).to be_a(Time)
      end
    end

    context "when transitioning from review to done" do
      before do
        repo.update!(test_entry, { wf_step: "review" })
      end

      it "transitions to done when approved is true" do
        result = subject.submit(test_entry, approved: true)

        expect(result.wf_step).to eq("done")
        expect(result.status).to eq("completed")
        expect(result.completed_at).to be_a(Time)
      end
    end

    context "when transitioning from review to annotate" do
      before do
        repo.update!(test_entry, { wf_step: "review", submitted_by_id: 123 })
      end

      it "transitions back to annotate when approved is false" do
        result = subject.submit(test_entry, approved: false)

        expect(result.wf_step).to eq("annotate")
        expect(result.status).to eq("in_progress")
        expect(result.completed_at).to be_nil
      end
    end

    context "email snapshots stay paired with their ids" do
      # Use a context carrying a known actor so we can assert the email snapshot
      let(:auth_context) do
        Verse::Auth::Context.new(["*.*.*"], metadata: { id: 999, email: "actor@example.com", role: "admin" })
      end

      it "records submitted_by_email alongside submitted_by_id when annotating" do
        repo.update!(test_entry, { wf_step: "annotate" })
        # No sampling -> annotate transitions straight to done
        dataset_repo.update!(dataset_id, { workflow_configuration: { "sample_rate" => 0 } })

        result = subject.submit(test_entry)

        expect(result.submitted_by_id).to eq(999)
        expect(result.submitted_by_email).to eq("actor@example.com")
      end

      it "carries submitted_by_email into assigned_to_email when a review sends it back to annotate" do
        repo.update!(
          test_entry,
          {
            wf_step: "review",
            submitted_by_id: 42,
            submitted_by_email: "annotator@example.com"
          }
        )

        result = subject.submit(test_entry, approved: false)

        expect(result.wf_step).to eq("annotate")
        # Reviewer (acting account) recorded with its email
        expect(result.reviewed_by_id).to eq(999)
        expect(result.reviewed_by_email).to eq("actor@example.com")
        # Re-assigned to the original annotator, email snapshot preserved
        expect(result.assigned_to_id).to eq(42)
        expect(result.assigned_to_email).to eq("annotator@example.com")
      end
    end

    context "when entry does not exist" do
      it "raises a not found error" do
        expect { subject.submit(UUIDv7.generate) }
          .to raise_error(Verse::Error::NotFound)
      end
    end

    context "when review step is missing approved option" do
      before do
        repo.update!(test_entry, { wf_step: "review" })
      end

      it "raises a validation error" do
        expect { subject.submit(test_entry) }
          .to raise_error(Verse::Error::ValidationFailed, /Missing required option :approved/)
      end
    end
  end

  describe "#error" do
    let!(:test_entry) do
      repo.create(
        {
          project_id:,
          dataset_id:,
          resource: "test-video.mp4",
          status: "in_progress",
          wf_step: "annotate"
        }
      )
    end

    context "when transitioning from annotate to error" do
      it "updates the entry to error state" do
        result = subject.error(test_entry)

        expect(result.wf_step).to eq("error")
        expect(result.status).to eq("errored")
        expect(result.id).to eq(test_entry)
      end
    end

    context "when transitioning from review to error" do
      before do
        repo.update!(test_entry, { wf_step: "review" })
      end

      it "updates the entry to error state" do
        result = subject.error(test_entry)

        expect(result.wf_step).to eq("error")
        expect(result.status).to eq("errored")
      end
    end

    context "when passing optional parameters" do
      it "accepts additional options" do
        result = subject.error(test_entry, message: "Processing failed")

        expect(result.wf_step).to eq("error")
        expect(result.status).to eq("errored")
      end
    end

    context "when entry does not exist" do
      it "raises a not found error" do
        expect { subject.error(UUIDv7.generate) }
          .to raise_error(Verse::Error::NotFound)
      end
    end
  end

  describe "#reopen" do
    let!(:completed_entry) do
      repo.create(
        {
          project_id:,
          dataset_id:,
          resource: "completed-video.mp4",
          status: "completed",
          wf_step: "done",
          submitted_by_id: 42,
          submitted_by_email: "annotator@example.com",
          reviewed_by_id: 43,
          reviewed_by_email: "reviewer@example.com"
        }
      )
    end

    context "when entry is not completed" do
      it "raises ValidationFailed" do
        pending_entry = repo.create(
          {
            project_id:,
            dataset_id:,
            resource: "pending-video.mp4",
            status: "pending",
            wf_step: "annotate"
          }
        )

        expect { subject.reopen(pending_entry, target_step: "review") }
          .to raise_error(Verse::Error::ValidationFailed, /Only completed entries can be reopened/)
      end
    end

    context "when entry is completed, sets the entry to Unassigned", as: :admin do
      subject { described_class.new(current_auth_context) }

      it "records the actor as reopened_by" do
        result = subject.reopen(completed_entry, target_step: "review")

        expect(result.reopened_by_id).to eq(1)
        expect(result.reopened_by_email).to eq("admin@example.com")
      end

      it "moves back to the requested step and assigns a new timestamp on re-completion" do
        # CURRENT_TIMESTAMP is fixed per transaction. Seed an earlier cycle only
        # in this rollback-isolated fixture so replacement can be asserted.
        previous_completed_at = Time.utc(2000, 1, 1)
        repo.client do |db|
          db.run("ALTER TABLE entries DISABLE TRIGGER trg_set_entry_completed_at")
          begin
            db[:entries].where(id: completed_entry).update(completed_at: previous_completed_at)
          ensure
            db.run("ALTER TABLE entries ENABLE TRIGGER trg_set_entry_completed_at")
          end
        end
        expect(repo.find!(completed_entry).completed_at).to eq(previous_completed_at)
        result = subject.reopen(completed_entry, target_step: "review")

        expect(result.wf_step).to eq("review")
        expect(result.status).to eq("pending")
        expect(result.assigned_to_id).to be_nil
        expect(result.assigned_to_email).to be_nil
        expect(result.reopened_by_id).to eq(1)
        expect(result.reopened_by_email).to eq("admin@example.com")
        expect(result.completed_at).to be_nil

        completed = subject.submit(completed_entry, approved: true)
        expect(completed.status).to eq("completed")
        expect(completed.completed_at).to be_a(Time)
        expect(completed.completed_at).to be > previous_completed_at
      end

      it "marks the dataset as in_progress when it was previously completed" do
        # Make the dataset completed by adding another completed entry
        repo.create(
          {
            project_id:,
            dataset_id:,
            resource: "other.mp4",
            status: "completed",
            wf_step: "done"
          }
        )

        # Reopen one entry
        subject.reopen(completed_entry, target_step: "review")

        expect(dataset_repo.find!(dataset_id).status).to eq("in_progress")
      end
    end

    context "when target_step is invalid" do
      it "raises ValidationFailed" do
        expect { subject.reopen(completed_entry, target_step: "export") }
          .to raise_error(Verse::Error::ValidationFailed, /Invalid reopen target step/)
      end
    end

    context "as org_owner with a membership on a foreign project", as: :org_owner do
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
      let(:foreign_completed_entry) do
        repo.create(
          project_id: foreign_project_id,
          dataset_id: foreign_dataset_id,
          resource: "foreign-completed.mp4",
          status: "completed",
          wf_step: "done",
          assigned_to_id: current_auth_context.metadata[:id],
          submitted_by_id: 42,
          submitted_by_email: "annotator@example.com",
          reviewed_by_id: 43,
          reviewed_by_email: "reviewer@example.com"
        )
      end

      context "as a reviewer member of the foreign project" do
        before do
          project_member_repo.create(
            project_id: foreign_project_id,
            account_id: current_auth_context.metadata[:id],
            role: "reviewer",
            name: "Org Owner User",
            email: "org_owner@example.com",
            invited_by_id: 1
          )
        end

        it "cannot reopen an entry there" do
          foreign_completed_entry

          expect { subject.reopen(foreign_completed_entry, target_step: "review") }
            .to raise_error(Verse::Error::RecordNotFound)
        end
      end

      context "as a project_owner member of the foreign project" do
        before do
          project_member_repo.create(
            project_id: foreign_project_id,
            account_id: current_auth_context.metadata[:id],
            role: "project_owner",
            name: "Org Owner User",
            email: "org_owner@example.com",
            invited_by_id: 1
          )
        end

        it "can reopen an entry there" do
          foreign_completed_entry

          result = subject.reopen(foreign_completed_entry, target_step: "review")

          expect(result.wf_step).to eq("review")
          expect(result.status).to eq("pending")
        end
      end
    end
  end

  describe "#reopen_targets" do
    let!(:completed_entry) do
      repo.create(
        {
          project_id:,
          dataset_id:,
          resource: "completed-video.mp4",
          status: "completed",
          wf_step: "done",
          submitted_by_id: 42,
          submitted_by_email: "annotator@example.com",
          reviewed_by_id: 43,
          reviewed_by_email: "reviewer@example.com"
        }
      )
    end
    it "returns the workflow steps a completed entry can be reopened to" do
      expect(subject.reopen_targets(completed_entry)).to eq(%w[annotate review])
    end
  end

  describe "#unassign_account_entries" do
    let(:account_id) { 123 }
    let(:another_account_id) { 456 }

    before do
      # Create another dataset and project for testing multiple datasets
      @another_project_id = project_repo.create(
        name: "Another Project",
        description: "Another test project",
        created_by_email: "user2@example.com",
        organization_id: 1
      )

      @another_dataset_id = dataset_repo.create(
        modality: "image",
        labels: ["cat", "dog"],
        labeling_configuration: { "width" => 200, "height" => 200 },
        workflow_configuration: {},
        project_id: @another_project_id
      )

      # Create entries assigned to account 123 in project 1
      @entry1_id = repo.create(
        project_id:,
        dataset_id:,
        resource: "http://example.com/video1.mp4",
        status: "pending",
        wf_step: "start",
        assigned_to_id: account_id
      )

      @entry2_id = repo.create(
        project_id:,
        dataset_id:,
        resource: "http://example.com/video2.mp4",
        status: "in_progress",
        wf_step: "annotate",
        assigned_to_id: account_id
      )

      # Create entry assigned to account 123 in another project
      @entry3_id = repo.create(
        project_id: @another_project_id,
        dataset_id: @another_dataset_id,
        resource: "http://example.com/image1.jpg",
        status: "pending",
        wf_step: "start",
        assigned_to_id: account_id
      )

      # Create entry assigned to different account in project 1
      @other_account_entry_id = repo.create(
        project_id:,
        dataset_id:,
        resource: "http://example.com/video3.mp4",
        status: "pending",
        wf_step: "start",
        assigned_to_id: another_account_id
      )

      # Create entry with no assignment in project 1
      @unassigned_entry_id = repo.create(
        project_id:,
        dataset_id:,
        resource: "http://example.com/video4.mp4",
        status: "pending",
        wf_step: "start",
        assigned_to_id: nil
      )
    end

    it "unassigns entries for the given account_id within the specified project_id only" do
      subject.unassign_account_entries(account_id, project_id)

      # Entries for the specified account in the specified project should be unassigned
      entry1 = repo.find!(@entry1_id)
      entry2 = repo.find!(@entry2_id)

      expect(entry1.assigned_to_id).to be_nil
      expect(entry2.assigned_to_id).to be_nil

      # Entry for same account in different project should remain assigned
      entry3 = repo.find!(@entry3_id)
      expect(entry3.assigned_to_id).to eq(account_id)

      # Entries for other accounts should remain assigned
      other_entry = repo.find!(@other_account_entry_id)
      expect(other_entry.assigned_to_id).to eq(another_account_id)

      # Already unassigned entries should remain unassigned
      unassigned_entry = repo.find!(@unassigned_entry_id)
      expect(unassigned_entry.assigned_to_id).to be_nil
    end

    it "handles accounts with no entries in the specified project" do
      expect { subject.unassign_account_entries(99_999, project_id) }.not_to raise_error
    end

    it "unassigns entries from multiple datasets within the same project" do
      # Create another dataset in the same project
      another_dataset_in_same_project = dataset_repo.create(
        modality: "image",
        labels: ["bird", "fish"],
        labeling_configuration: { "width" => 300, "height" => 300 },
        workflow_configuration: {},
        project_id: project_id
      )

      entry4_id = repo.create(
        project_id:,
        dataset_id: another_dataset_in_same_project,
        resource: "http://example.com/image2.jpg",
        status: "pending",
        wf_step: "start",
        assigned_to_id: account_id
      )

      subject.unassign_account_entries(account_id, project_id)

      # Verify all entries from different datasets in same project are unassigned
      entry1 = repo.find!(@entry1_id)
      entry2 = repo.find!(@entry2_id)
      entry4 = repo.find!(entry4_id)

      expect(entry1.assigned_to_id).to be_nil
      expect(entry2.assigned_to_id).to be_nil
      expect(entry4.assigned_to_id).to be_nil
    end

    it "only affects entries in the specified project" do
      subject.unassign_account_entries(account_id, project_id)

      # Count entries that were changed
      all_entries = repo.index({})
      project1_entries = all_entries.select { |e| e.project_id == project_id }
      project2_entries = all_entries.select { |e| e.project_id == @another_project_id }

      # In project 1: should have 3 unassigned entries (2 from account_id + 1 originally unassigned)
      project1_unassigned = project1_entries.select { |e| e.assigned_to_id.nil? }
      expect(project1_unassigned.count).to eq(3)

      # In project 2: entry should still be assigned to account_id
      project2_assigned = project2_entries.select { |e| e.assigned_to_id == account_id }
      expect(project2_assigned.count).to eq(1)
    end
  end

  describe "#duplicate_entries" do
    let(:new_dataset_id) do
      dataset_repo.create(
        modality: "video",
        labels: ["cat", "dog"],
        labeling_configuration: { "width" => 100, "height" => 100 },
        workflow_configuration: {},
        project_id: project_id
      )
    end

    # A source whose media is already processed (advanced into the annotation
    # workflow). Its duplicate must not be reprocessed.
    let!(:entry_processed) do
      repo.create(
        project_id: project_id,
        dataset_id: dataset_id,
        resource: "http://example.com/processed.mp4",
        status: "pending",
        wf_step: "annotate"
      )
    end

    # A source still being processed: its media job is in flight (status
    # "processing", job_id set, still at "start").
    let(:in_flight_job_id) { UUIDv7.generate }
    let!(:entry_in_progress) do
      repo.create(
        project_id: project_id,
        dataset_id: dataset_id,
        resource: "http://example.com/in-progress.mp4",
        status: "processing",
        wf_step: "start",
        job_id: in_flight_job_id
      )
    end

    # Duplicated media shares the source's resource, so a duplicate never runs
    # its own processing job (created via no_event). A processed source is
    # advanced off "start" immediately. Sources still processing are skipped.
    it "advances a processed source's duplicate off start without reprocessing" do
      allow(subject.send(:entries)).to receive(:no_event).and_call_original
      repo.update!(entry_processed, { status: "completed", wf_step: "done" })
      original_completed_at = repo.find!(entry_processed).completed_at
      expect(original_completed_at).to be_a(Time)

      subject.duplicate_entries(new_dataset_id, duping_dataset_id: dataset_id, entry_ids: [entry_processed])

      expect(subject.send(:entries)).to have_received(:no_event)
      duplicated = repo.index({ dataset_id: new_dataset_id }).first
      expect(duplicated.wf_step).to eq("annotate")
      expect(duplicated.status).to eq("pending")
      expect(duplicated.job_id).to be_nil
      expect(duplicated.resource).to eq("http://example.com/processed.mp4")
      expect(duplicated.completed_at).to be_nil
      expect(repo.find!(entry_processed).completed_at).to eq(original_completed_at)
    end

    it "resets the duplicated deadline even when the destination Dataset has a date" do
      date = Date.today + 10
      repo.update!(entry_processed, { delivery_date: date })
      dataset_repo.update!(new_dataset_id, { delivery_date: date })
      subject.duplicate_entries(new_dataset_id, duping_dataset_id: dataset_id, entry_ids: [entry_processed])
      expect(repo.index({ dataset_id: new_dataset_id }).first.delivery_date).to be_nil
      expect(repo.find!(entry_processed).delivery_date).to eq(date)
    end

    it "skips a source still being processed" do
      subject.duplicate_entries(new_dataset_id, duping_dataset_id: dataset_id, entry_ids: [entry_in_progress])

      expect(repo.index({ dataset_id: new_dataset_id }).count).to eq(0)
    end

    it "duplicates only processed entries when entry_ids is nil, skipping in-progress ones" do
      processed_count = repo.index({ dataset_id: dataset_id }).reject { |e| e.status == "processing" }.count

      subject.duplicate_entries(new_dataset_id, duping_dataset_id: dataset_id)

      duplicated_entries = repo.index({ dataset_id: new_dataset_id })
      expect(duplicated_entries.count).to eq(processed_count)
      expect(duplicated_entries.map(&:resource)).not_to include("http://example.com/in-progress.mp4")
    end

    context "with annotations" do
      let(:annotation_repo) { Annotation::Repository.new(auth_context) }

      before do
        annotation_repo.create(
          project_id: project_id,
          dataset_id: dataset_id,
          entry_id: entry_processed,
          shape_type: "bounding-box",
          shape_args: { x: 10, y: 20, width: 30, height: 40 },
          category: "cat",
          properties: { label: "cat" },
          created_by_email: "user@example.com"
        )
      end

      it "duplicates annotations when with_annotations is true" do
        subject.duplicate_entries(
          new_dataset_id,
          duping_dataset_id: dataset_id,
          entry_ids: [entry_processed],
          with_annotations: true
        )

        duplicated_entries = repo.index({ dataset_id: new_dataset_id })
        expect(duplicated_entries.count).to eq(1)

        duplicated_annotations = annotation_repo.index({ entry_id: duplicated_entries.first.id })
        expect(duplicated_annotations.count).to eq(1)
        expect(duplicated_annotations.first.created_by_email).to eq("user@example.com")
      end

      it "does not duplicate annotations when with_annotations is false" do
        subject.duplicate_entries(
          new_dataset_id,
          duping_dataset_id: dataset_id,
          entry_ids: [entry_processed],
          with_annotations: false
        )

        duplicated_entries = repo.index({ dataset_id: new_dataset_id })
        expect(duplicated_entries.count).to eq(1)

        duplicated_annotations = annotation_repo.index({ entry_id: duplicated_entries.first.id })
        expect(duplicated_annotations.count).to eq(0)
      end

      it "starts every duplicated annotation at version 1 with its own created history row" do
        subject.duplicate_entries(
          new_dataset_id,
          duping_dataset_id: dataset_id,
          entry_ids: [entry_processed],
          with_annotations: true
        )

        duplicated_entries = repo.index({ dataset_id: new_dataset_id })
        duplicated_annotation = annotation_repo.index({ entry_id: duplicated_entries.first.id }).first

        expect(duplicated_annotation.version).to eq(1)

        rows = subject.annotations.client do |db|
          db[:annotation_changes].where(annotation_id: duplicated_annotation.id).all
        end
        expect(rows.size).to eq(1)
        expect(rows.first[:op]).to eq("created")
        expect(rows.first[:version]).to eq(1)
      end

      it "records deleted_at / deleted_by_email as + entries when copying a soft-deleted annotation" do
        annotation_repo.client do |db|
          db[:annotations].where(entry_id: entry_processed)
                          .update(deleted_at: Time.now.utc, deleted_by_email: "user@example.com")
        end

        subject.duplicate_entries(
          new_dataset_id,
          duping_dataset_id: dataset_id,
          entry_ids: [entry_processed],
          with_annotations: true
        )

        duplicated_entries = repo.index({ dataset_id: new_dataset_id })
        duplicated_annotation = annotation_repo.index({ entry_id: duplicated_entries.first.id }).first
        expect(duplicated_annotation.deleted_at).not_to be_nil

        rows = subject.annotations.client do |db|
          db[:annotation_changes].where(annotation_id: duplicated_annotation.id).all
        end
        changes = rows.first[:changes]
        expect(changes).to include(["+", "deleted_by_email", nil, "user@example.com"])
        expect(changes.any? { |c| c[1] == "deleted_at" && c[0] == "+" }).to be(true)
      end
    end
  end

  describe "#workflow_callback" do
    # Define a minimal test workflow class for testing
    let(:test_workflow_class) do
      Class.new(Workflow::Base) do
        aasm do
          state :start, initial: true
          state :qc
          state :annotate
          state :review
          state :done
          state :error

          event :resolve_external, after: :on_submit do
            transitions from: :qc, to: :annotate, if: :notes?
            transitions from: :qc, to: :review,   unless: :notes?
          end

          event :submit, after: :on_submit do
            transitions from: :start, to: :qc
          end

          event :error do
            transitions from: [:qc, :review, :annotate], to: :error
          end
        end

        def notes?
          @submit_opts[:has_notes] == true
        end

        def on_submit
          entries.auth_context.metadata[:id]
          from_state = aasm.from_state
          to_state = aasm.to_state

          assigned_to_id =
            case from_state
            when :qc
              to_state == :annotate ? @entry.submitted_by_id : @entry.reviewed_by_id
            end

          entries.submit(
            entry.id,
            {
              wf_step: aasm.current_state.to_s,
              status: aasm.current_state == :done ? "completed" : "in_progress",
              assigned_to_id: assigned_to_id
            }
          )
        end

        def self.definition
          # Minimal definition — external_steps is tested via workflows expo
          Class.new do
            def self.name = "test-qc-workflow"
            def self.label = "Test QC"
            def self.description = "Test"
            def self.steps = []
            def self.allowed_note_feed = %w[qc review annotate]
            def self.external_steps = %w[qc]
          end
        end
      end
    end

    let(:qc_dataset_id) do
      # Register the test workflow
      Workflow::Registry.register(:test, "test-qc-workflow", klass: test_workflow_class)

      dataset_repo.create(
        modality: "image",
        labels: ["cat"],
        labeling_configuration: {},
        workflow_name: "test-qc-workflow",
        workflow_configuration: {
          "qc" => { "callback_token" => "test-token" }
        },
        project_id:
      )
    end

    let(:qc_entry) do
      repo.create(
        priority: 1,
        resource: "http://example.com/img.jpg",
        name: "img.jpg",
        project_id:,
        wf_step: "qc",
        status: "in_progress",
        assigned_to_id: 1,
        submitted_by_id: 42,
        submitted_by_email: "annotator@example.com",
        reviewed_by_id: 43,
        reviewed_by_email: "reviewer@example.com",
        dataset_id: qc_dataset_id
      )

      repo.find_by!({ dataset_id: qc_dataset_id })
    end

    let!(:qc_annotation_id) do
      annotation_repo = Annotation::Repository.new(auth_context)
      annotation_repo.create(
        id: UUIDv7.generate,
        entry_id: qc_entry.id,
        project_id:,
        dataset_id: qc_dataset_id,
        created_by_email: "user@example.com",
        shape_type: "bbox",
        shape_args: { x: 10, y: 20, width: 50, height: 50 },
        category: "cat",
        metadata: {}
      )
    end

    after do
      Workflow::Registry.clear(:test)
    end

    it "updates annotations, creates note_feeds, and returns to annotate when notes are present" do
      payload = {
        token: "test-token",
        annotations: [
          {
            id: qc_annotation_id,
            shape_type: "bbox",
            shape_args: { x: 10, y: 20, width: 50, height: 50 },
            category: "cat",
            metadata: { qc_score: 0.95 }
          }
        ],
        notes: [
          {
            body: "QC found issues — please fix",
            annotation_id: nil,
            anchor_type: "entry",
            position: nil
          }
        ]
      }

      result = subject.workflow_callback(qc_entry.id, payload)

      # Notes present → return to annotate for fixes, assigned to original annotator
      expect(result.wf_step).to eq("annotate")
      expect(result.status).to eq("in_progress")
      expect(result.assigned_to_id).to eq(42)

      # Check annotation was updated
      annotation_repo = Annotation::Repository.new(auth_context)
      updated_anno = annotation_repo.find!(qc_annotation_id)

      expect(updated_anno.metadata).not_to be_empty
      expect(updated_anno.metadata.to_s).to include("qc_score")

      # Check note feed was created
      note_feed_repo = NoteFeed::Repository.new(auth_context)
      feeds = note_feed_repo.index({ entry_id: qc_entry.id })
      expect(feeds.count).to eq(1)
      expect(feeds.first.content_md).to eq("QC found issues — please fix")
    end

    it "advances to review when no notes are present in callback" do
      payload = {
        token: "test-token",
        annotations: [
          {
            id: qc_annotation_id,
            shape_type: "bbox",
            shape_args: { x: 10, y: 20, width: 50, height: 50 },
            category: "cat",
            metadata: { qc_score: 0.95 }
          }
        ],
        notes: []
      }

      result = subject.workflow_callback(qc_entry.id, payload)

      # No notes → advance to review, assigned to reviewer
      expect(result.wf_step).to eq("review")
      expect(result.status).to eq("in_progress")
      expect(result.assigned_to_id).to eq(43)
    end

    it "raises error if callback token does not match" do
      payload = {
        token: "wrong-token",
        annotations: []
      }

      expect {
        subject.workflow_callback(qc_entry.id, payload)
      }.to raise_error(Verse::Error::Unauthorized)
    end

    it "raises error if entry is not in qc step" do
      entry_in_start = repo.create(
        priority: 1,
        resource: "http://example.com/other.jpg",
        name: "other.jpg",
        project_id:,
        wf_step: "start",
        status: "pending",
        dataset_id: qc_dataset_id
      )

      payload = { token: "test-token", annotations: [] }

      expect {
        subject.workflow_callback(entry_in_start, payload)
      }.to raise_error(AASM::InvalidTransition)
    end
  end

  describe "#notify_activity" do
    let(:annotator_ctx) do
      Verse::Auth::Context.new(["*.*.*"], metadata: { id: 4, email: "annotator@example.com", role: "annotator" })
    end
    subject(:activity_service) { described_class.new(annotator_ctx) }

    before do
      ProjectMember::Repository.new(auth_context).create(
        project_id: project_id,
        account_id: 4,
        name: "Annotator User",
        email: "annotator@example.com",
        role: "annotator",
        invited_by_id: 1
      )
    end

    let!(:annotate_entry) do
      repo.no_event do
        repo.create(
          {
            priority: 1,
            dataset_id:,
            resource: "notify-activity.mp4",
            status: "in_progress",
            wf_step: "annotate",
            project_id: project_id,
            assigned_to_id: 4,
            assigned_to_email: "annotator@example.com"
          }
        )
      end
    end

    let(:slot_repo) { EntryTimeSlot::Repository.new(auth_context) }
    let(:work_repo) { EntryWorkTime::Repository.new(auth_context) }

    it "creates a slot and an open work-time row for the assignee" do
      result = activity_service.notify_activity(annotate_entry)

      expect(result).to eq({ data: { attributes: { accepted: true } } })
      expect(slot_repo.table.where(entry_id: annotate_entry).count).to eq(1)
      expect(work_repo.table.where(entry_id: annotate_entry, account_id: 4).count).to eq(1)
    end

    it "returns accepted=true but writes nothing when the caller is not the assignee" do
      admin_ctx = Verse::Auth::Context.new(["*.*.*"], metadata: { id: 1, email: "admin@example.com", role: "admin" })
      result = described_class.new(admin_ctx).notify_activity(annotate_entry)

      expect(result[:data][:attributes][:accepted]).to be true
      expect(slot_repo.table.where(entry_id: annotate_entry).count).to eq(0)
      expect(work_repo.table.where(entry_id: annotate_entry).count).to eq(0)
    end
  end

  describe "time tracking rollup on submit/error" do
    let(:slot_repo) { EntryTimeSlot::Repository.new(auth_context) }
    let(:work_repo) { EntryWorkTime::Repository.new(auth_context) }

    let!(:annotate_entry) do
      repo.no_event do
        repo.create(
          {
            priority: 1,
            dataset_id:,
            resource: "rollup-entry.mp4",
            status: "in_progress",
            wf_step: "annotate",
            project_id: project_id,
            assigned_to_id: 10,
            assigned_to_email: "annotator@example.com"
          }
        )
      end
    end

    def touch_entry(entry_id, account_id: 10, at: Time.utc(2026, 11, 3, 10, 30, 15))
      TimeTracking.safe_touch(
        entry_repo: repo,
        slot_repo: slot_repo,
        work_repo: work_repo,
        entry_id: entry_id,
        account_id: account_id,
        email: "annotator@example.com",
        at: at
      )
    end

    it "submit rolls up the leaving step's open sessions into time_tracking" do
      touch_entry(annotate_entry)

      result = subject.submit(annotate_entry)

      expect(result.time_tracking).to be_a(Hash)
      expect(result.time_tracking[:annotate]).to be_a(Integer)
      expect(result.time_tracking[:annotate]).to be > 0
      # session finalized
      row = work_repo.table.where(entry_id: annotate_entry, account_id: 10).first
      expect(row[:session_started_at]).to be_nil
    end

    it "error rolls up the step being left (not 'error')" do
      touch_entry(annotate_entry)

      subject.error(annotate_entry)

      row = work_repo.table.where(entry_id: annotate_entry, account_id: 10).first
      expect(row[:seconds]).to be > 0
      expect(Entry::Repository.new(auth_context).find!(annotate_entry).time_tracking[:annotate]).to be > 0
    end

    it "a wf_step PATCH rolls up the old step" do
      touch_entry(annotate_entry)

      record = deserialize(
        data: { type: Resource::Dataset::Entries, id: annotate_entry,
                attributes: { wf_step: "review" } }
      )
      result = subject.update(record)

      expect(result.wf_step).to eq("review")
      expect(result.time_tracking).to be_a(Hash)
      expect(result.time_tracking[:annotate]).to be_a(Integer)
      expect(result.time_tracking[:annotate]).to be > 0
      # session finalized
      row = work_repo.table.where(entry_id: annotate_entry, account_id: 10).first
      expect(row[:session_started_at]).to be_nil
    end

    it "a refused wf_step PATCH leaves sessions untouched" do
      touch_entry(annotate_entry)

      allow(subject.entries).to receive(:update!).and_raise("ERROR")

      record = deserialize(
        data: { type: Resource::Dataset::Entries, id: annotate_entry,
                attributes: { wf_step: "review" } }
      )
      expect { subject.update(record) }.to raise_error("ERROR")

      # Sessions still open — not rolled up
      row = work_repo.table.where(entry_id: annotate_entry, account_id: 10).first
      expect(row[:session_started_at]).not_to be_nil
      expect(row[:seconds]).to eq(0)
    end
  end
end

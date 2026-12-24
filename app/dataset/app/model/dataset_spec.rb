# frozen_string_literal: true

require "spec_helper"

RSpec.describe Dataset, database: true do
  describe Dataset::Repository do
    subject{ described_class.new(Verse::Auth::Context.new) }

    it "can be instantiated" do
      expect(subject).to be_a(Dataset::Repository)
    end

    let(:auth_context) { Verse::Auth::Context[:system] }
    let(:sys_subject)  { Dataset::Repository.new(auth_context) }
    let(:entry_repo)   { Entry::Repository.new(auth_context) }
    let(:project_repo) { Project::Repository.new(auth_context) }

    let!(:project_id) do
      project_repo.create(
        name: "Test Project",
        description: "A test project",
        created_by_email: "user@example.com",
        organization_id: 1
      )
    end

    let!(:dataset_id) do
      sys_subject.create(
        modality: "video",
        labels: ["cat", "dog"],
        labeling_configuration: {},
        workflow_configuration: {},
        project_id:
      )
    end

    describe "#configured_category_ids" do
      it "extracts all category IDs from a labeling_configuration hash" do
        record = Dataset::Record.new(
          {
            labeling_configuration: {
              "idah-video:bounding-box" => { values: [{ id: "cat" }, { id: "dog" }] },
              "idah-video:polygon" => { values: [{ id: "bird" }] }
            }
          }
        )

        expect(record.configured_category_ids).to match_array(%w[cat dog bird])
      end

      it "returns empty array for an empty config" do
        record = Dataset::Record.new({ labeling_configuration: {} })

        expect(record.configured_category_ids).to eq([])
      end

      it "skips tool configs that have no values key" do
        record = Dataset::Record.new(
          { labeling_configuration: { "idah-video:bbox" => { not_values: true } } }
        )
        expect(record.configured_category_ids).to eq([])
      end
    end

    describe "#syncing_stats" do
      def record(syncing_stats:, syncing_stats_at:)
        Dataset::Record.new({ syncing_stats:, syncing_stats_at: })
      end

      it "is true while the sweep's heartbeat is fresh" do
        expect(record(syncing_stats: true, syncing_stats_at: Time.now).syncing_stats).to be(true)
      end

      it "is false once the heartbeat is stale (sweep died or event was lost)" do
        stale_at = Time.now - Dataset::SYNCING_STATS_STALE_AFTER - 1
        expect(record(syncing_stats: true, syncing_stats_at: stale_at).syncing_stats).to be(false)
      end

      it "is false without a heartbeat" do
        expect(record(syncing_stats: true, syncing_stats_at: nil).syncing_stats).to be(false)
      end

      it "is false when the flag is off" do
        expect(record(syncing_stats: false, syncing_stats_at: Time.now).syncing_stats).to be(false)
      end
    end

    describe "#update_progress!" do
      subject { sys_subject }

      # The DB counter trigger only adjusts completed/in_progress counts on a
      # status change (UPDATE), so entries must be created pending then transitioned.
      def add_entry(status)
        id = entry_repo.create({ project_id:, dataset_id:, status: "pending", wf_step: "start" })
        entry_repo.update!(id, { status: }) unless status == "pending"
        id
      end

      it "stays pending when entries exist but none are assigned or completed" do
        add_entry("pending")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("pending")
      end

      it "becomes in_progress when an entry is assigned (in_progress)" do
        add_entry("in_progress")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")
      end

      it "stays in_progress when a submitted entry is pending (awaiting review)" do
        id = entry_repo.create({ project_id:, dataset_id:, status: "pending", wf_step: "review" })
        entry_repo.update!(id, { submitted_by_id: 1, submitted_by_email: "a@example.com" })

        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")
      end

      it "becomes in_progress when some but not all entries are completed" do
        add_entry("completed")
        add_entry("pending")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")
      end

      it "becomes completed when all entries are completed" do
        add_entry("completed")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("completed")
      end

      it "does not count errored entries as completed progress" do
        add_entry("errored")
        sys_subject.update_progress!(dataset_id)

        dataset = sys_subject.find!(dataset_id)
        expect(dataset.entries_completed_count).to eq(0)
        expect(dataset.progress).to eq(0.0)
        expect(dataset.status).to eq("pending")
      end

      it "counts errored entries in the progress denominator" do
        add_entry("completed")
        add_entry("pending")
        add_entry("pending")
        add_entry("errored")

        sys_subject.update_progress!(dataset_id)

        dataset = sys_subject.find!(dataset_id)
        expect(dataset.progress).to eq(0.25)
        expect(dataset.status).to eq("in_progress")
      end

      it "stays in_progress when completed entries also have errored entries" do
        add_entry("completed")
        add_entry("errored")

        sys_subject.update_progress!(dataset_id)

        dataset = sys_subject.find!(dataset_id)
        expect(dataset.progress).to eq(0.5)
        expect(dataset.status).to eq("in_progress")
      end

      it "excludes submitted errored entries from submitted progress" do
        id = entry_repo.create({ project_id:, dataset_id:, status: "pending", wf_step: "review" })
        entry_repo.update!(id, { submitted_by_id: 1, submitted_by_email: "a@example.com" })
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")

        entry_repo.update!(id, { status: "errored" })
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("pending")

        entry_repo.update!(id, { status: "pending" })
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")
      end

      it "resets to pending with zero progress when the last entry is deleted" do
        entry_id = add_entry("completed")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("completed")

        entry_repo.delete!(entry_id)
        sys_subject.update_progress!(dataset_id)

        dataset = sys_subject.find!(dataset_id)
        expect(dataset.status).to eq("pending")
        expect(dataset.progress).to eq(0.0)
      end

      %w[pending in_progress errored].each do |status|
        it "recalculates progress after deleting a #{status} entry" do
          add_entry("completed")
          entry_id = add_entry(status)
          sys_subject.update_progress!(dataset_id)

          entry_repo.delete!(entry_id)
          sys_subject.update_progress!(dataset_id)

          dataset = sys_subject.find!(dataset_id)
          expect(dataset.progress).to eq(1.0)
          expect(dataset.status).to eq("completed")
        end
      end

      it "recalculates progress after deleting a completed entry" do
        completed_entry_id = add_entry("completed")
        add_entry("pending")
        sys_subject.update_progress!(dataset_id)

        entry_repo.delete!(completed_entry_id)
        sys_subject.update_progress!(dataset_id)

        dataset = sys_subject.find!(dataset_id)
        expect(dataset.progress).to eq(0.0)
        expect(dataset.status).to eq("pending")
      end

      it "reopens a completed dataset to in_progress when a new unassigned entry is added" do
        add_entry("completed")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("completed")

        add_entry("pending")
        sys_subject.update_progress!(dataset_id)
        expect(sys_subject.find!(dataset_id).status).to eq("in_progress")
      end

      it "decrements completed counter when a completed entry is moved to in_progress" do
        add_entry("completed")
        subject.update_progress!(dataset_id)

        dataset = subject.find!(dataset_id)
        expect(dataset.entries_completed_count).to eq(1)
        expect(dataset.entries_in_progress_count).to eq(0)

        completed_entry = Entry::Repository.new(auth_context)
                                           .index({ dataset_id: dataset_id, status: "completed" }).first
        Entry::Repository.new(auth_context).update!(completed_entry.id, { status: "in_progress" })

        dataset = subject.find!(dataset_id)
        expect(dataset.entries_completed_count).to eq(0)
        expect(dataset.entries_in_progress_count).to eq(1)

        subject.update_progress!(dataset_id)
        expect(subject.find!(dataset_id).status).to eq("in_progress")
      end
    end

    # The config is not a column of `datasets`: every read computes it from the
    # version the dataset points at, through the repository's base query.
    describe "computed labeling_configuration" do
      let(:config) { { "tool" => { values: [{ id: "cat" }] } } }
      let(:attributes) do
        {
          modality: "video",
          labels: ["cat", "dog"],
          labeling_configuration: config,
          workflow_configuration: {},
          project_id: project_id
        }
      end

      it "find carries the config from the dataset's current version" do
        id = sys_subject.create(attributes)

        expect(sys_subject.find!(id).labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
      end

      it "index carries the config" do
        id = sys_subject.create(attributes)

        expect(sys_subject.index({ id: id }).first.labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
      end

      it "is carried when a dataset is loaded through included: [:dataset]" do
        id = sys_subject.create(attributes)
        entry_id = entry_repo.create({ project_id:, dataset_id: id, status: "pending", wf_step: "start" })

        entry = entry_repo.find!(entry_id, included: [:dataset])

        expect(entry.dataset.labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
      end

      it "create returns the generated id" do
        id = sys_subject.create(attributes)

        expect(id).to be_a(String)
        expect(sys_subject.find!(id).id).to eq(id)
      end

      it "inserts the dataset and its own version 1 together" do
        id = sys_subject.create(attributes)

        # The dataset -> version key is DEFERRABLE INITIALLY DEFERRED, so it is
        # only checked at commit; force the check now to prove the version row
        # exists.
        sys_subject.client { |db| db.execute("SET CONSTRAINTS ALL IMMEDIATE") }

        expect(sys_subject.find!(id).labeling_configuration).to eq(tool: { values: [{ id: "cat" }] })
      end

      it "update still works with the added select" do
        id = sys_subject.create(attributes)

        sys_subject.update!(id, { name: "Renamed" })

        expect(sys_subject.find!(id).name).to eq("Renamed")
      end

      it "delete still works with the added select" do
        id = sys_subject.create(attributes)

        sys_subject.delete!(id)

        expect(sys_subject.find(id)).to be_nil
      end

      it "lock! still works with the added select" do
        id = sys_subject.create(attributes)

        sys_subject.transaction do
          expect(sys_subject.lock!(id).id).to eq(id)
        end
      end

      it "drops input-only attributes before the insert" do
        id = sys_subject.create(
          attributes.merge(
            base_version_id: "base", label_config_template_id: "template", source_dataset_id: "source"
          )
        )

        expect(sys_subject.find!(id).base_version_id).to be_nil
      end
    end

    # The `label_config_template_id` filter resolves to the template's versions,
    # so a caller can ask for "the datasets on this template" without listing
    # every version id (which grows with each template save).
    describe "label_config_template_id filter" do
      let(:template_repo) { LabelConfigTemplate::Repository.new(auth_context) }
      let(:versions) { LabelConfigVersion::Service.new(auth_context) }

      let!(:template_id) do
        template_repo.create(
          organization_id: 1,
          name: "Vehicles",
          modality: "idah-image",
          labeling_configuration: {},
          created_by_id: 1,
          updated_by_id: 1
        )
      end

      let!(:template_version_id) do
        versions.create_template_version(template_id, { "tool" => { "values" => [], "properties" => [] } })
      end

      let!(:on_template_id) do
        sys_subject.create(
          modality: "idah-image",
          labels: [],
          labeling_configuration: {},
          workflow_configuration: {},
          project_id: project_id,
          label_config_version_id: template_version_id
        )
      end

      it "returns only the datasets whose version belongs to the template" do
        result = sys_subject.index({ label_config_template_id: template_id })

        expect(result.map(&:id)).to eq([on_template_id])
      end

      it "returns nothing for a template with no datasets" do
        expect(sys_subject.index({ label_config_template_id: 999_999 })).to be_empty
      end
    end
  end

  describe "#lock!" do
    let(:auth_context) { Verse::Auth::Context[:system] }

    subject { Dataset::Repository.new(auth_context) }

    let(:project_repo) { Project::Repository.new(auth_context) }

    let!(:project_id) do
      project_repo.create(
        name: "Test Project",
        description: "A test project",
        created_by_email: "user@example.com",
        organization_id: 1
      )
    end

    let!(:dataset_id) do
      subject.create(
        modality: "video",
        labels: ["cat", "dog"],
        labeling_configuration: {},
        workflow_configuration: {},
        project_id: project_id
      )
    end

    before do
      subject.update!(
        dataset_id,
        { feedback_configuration: { "aB3kF9mN2q" => { label: "Fix this" } } }
      )
    end

    it "returns the record with decoded JSONB columns" do
      dataset = nil
      subject.transaction do
        dataset = subject.lock!(dataset_id)
      end

      expect(dataset.id).to eq(dataset_id)
      expect(dataset.feedback_configuration).to eq(aB3kF9mN2q: { label: "Fix this" })
    end

    it "raises NotFound when the row does not exist" do
      expect { subject.lock!(UUIDv7.generate) }.to raise_error(Verse::Error::NotFound)
    end

    it "acquires a SELECT ... FOR UPDATE lock on the row" do
      # Other threads/connections cannot see rows created inside the spec's
      # rollback transaction, so a true cross-connection "block until commit"
      # probe is not possible here. Instead verify directly that `lock!` issues
      # a row-level FOR UPDATE lock: a SELECT FOR UPDATE holds a granted
      # RowShareLock on the table (added on top of a plain MVCC read).
      modes = nil
      subject.transaction do
        subject.lock!(dataset_id)

        modes = subject.client do |db|
          db[:pg_locks]
            .where(granted: true)
            .where(Sequel.lit("relation = 'datasets'::regclass"))
            .select_map(:mode)
        end
      end

      expect(modes).to include("RowShareLock")
    end
  end
end

# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfig::SweepJob, database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }
  let(:annotations) { Annotation::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }
  let(:stats) { EntryStat::Repository.new(system) }

  def config(values: [], properties: [])
    { "tool" => { "values" => values, "properties" => properties } }
  end

  before do
    @project_id = projects.create(name: "Sweep", created_by_email: "system@example.com", organization_id: 1)
    @dataset_id = datasets.create(
      project_id: @project_id,
      modality: "image",
      labels: [],
      labeling_configuration: config(values: [{ "id" => "cat" }]),
      workflow_configuration: {}
    )
    @v1 = datasets.find!(@dataset_id).label_config_version_id
    @entry_id = entries.create(
      project_id: @project_id, dataset_id: @dataset_id, status: "pending", wf_step: "start"
    )
    # A second version with the same config: annotations created before the move
    # are checked against v1, so the sweep over v2 re-stamps the passing ones.
    @v2 = versions.create(
      dataset_id: @dataset_id,
      version: 2,
      labeling_configuration: config(values: [{ "id" => "cat" }])
    )
  end

  def stub_sweep_settings(batch_size: 200, batch_time_ms: 200, batch_chunk_size: 25, lock_timeout_ms: 3000)
    allow(Verse.config).to receive(:extra_fields).and_return(
      idah: {
        jobs: {
          label_config_sweep: {
            batch_size: batch_size,
            batch_time_ms: batch_time_ms,
            batch_chunk_size: batch_chunk_size,
            lock_timeout_ms: lock_timeout_ms
          }
        }
      }
    )
  end

  def create_annotation(category:, shape_type: "tool", entry_id: @entry_id)
    annotations.create(
      project_id: @project_id,
      dataset_id: @dataset_id,
      entry_id: entry_id,
      shape_type: shape_type,
      category: category,
      properties: {},
      shape_args: {},
      created_by_email: "system@example.com"
    )
  end

  def build_job(generation:, version_id: @v2)
    LabelConfig::SweepJob.new(
      "job-id",
      { dataset_id: @dataset_id, version_id: version_id, generation: generation }
    )
  end

  def run_job(generation:, version_id: @v2)
    commands = []
    job = build_job(generation: generation, version_id: version_id)
    job.run { |command, **opts| commands << [command, opts] }
    commands
  end

  def check_columns(annotation_id)
    annotations.client do |db|
      db[:annotations]
        .where(id: annotation_id)
        .select(
          :version,
          :label_config_version_id,
          :label_config_checked_version_id,
          :label_config_issues,
          :label_config_has_errors,
          :updated_at
        ).first
    end
  end

  def move_to(version_id)
    LabelConfigVersion::Service.new(system).move_dataset(@dataset_id, version_id, via: "apply")
  end

  def generation
    datasets.label_config_generation(@dataset_id)
  end

  def jobs
    Jobs::Repository.new(system).index({}, items_per_page: 100)
  end

  def jobs_count
    annotations.client { |db| db[:jobs].count }
  end

  describe "a move queues the sweep job", as: :project_owner do
    it "queues a job for the new generation when a project owner applies a version" do
      ProjectMember::Repository.new(system).create(
        project_id: @project_id,
        account_id: 3,
        email: "project_owner@example.com",
        role: "project_owner",
        invited_by_id: 1
      )
      templates = LabelConfigTemplate::Repository.new(system)
      template_id = templates.create(
        organization_id: 1,
        name: "T",
        modality: "image",
        labeling_configuration: {},
        created_by_id: 1,
        updated_by_id: 1
      ).to_i
      version_id = LabelConfigVersion::Service.new(system).create_template_version(
        template_id, config(values: [{ "id" => "cat" }])
      )

      expect {
        LabelConfigVersion::Service.new(current_auth_context).apply(version_id, [{ id: @dataset_id }])
      }.to change { jobs_count }.by(1)

      job = jobs.first
      expect(job.job_class).to eq("LabelConfig::SweepJob")
      expect(job.arguments[:dataset_id]).to eq(@dataset_id)
      expect(job.arguments[:version_id]).to eq(version_id)
      expect(job.arguments[:generation]).to eq(generation)
      expect(job.status).to eq("pending")
      expect(job.retry_count).to eq(0)
    ensure
      if template_id
        templates.client { |db| db[:label_config_versions].where(template_id: template_id).delete }
        templates.delete!(template_id)
      end
    end
  end

  describe "checking the dataset" do
    it "stamps passing annotations and flags the others" do
      passing = create_annotation(category: "cat")
      failing = create_annotation(category: "bird")
      move_to(@v2)

      run_job(generation: generation)

      expect(check_columns(passing)[:label_config_checked_version_id]).to eq(@v2)
      expect(check_columns(passing)[:label_config_version_id]).to eq(@v2)
      expect(check_columns(passing)[:label_config_has_errors]).to be(false)

      expect(check_columns(failing)[:label_config_checked_version_id]).to eq(@v2)
      expect(check_columns(failing)[:label_config_version_id]).to be_nil
      expect(check_columns(failing)[:label_config_has_errors]).to be(true)
    end

    it "clears syncing_stats when the generation still matches" do
      create_annotation(category: "cat")
      move_to(@v2)

      run_job(generation: generation)

      expect(datasets.find!(@dataset_id).syncing_stats).to be(false)
    end

    it "updates the entry's issue stats" do
      create_annotation(category: "bird")
      move_to(@v2)

      run_job(generation: generation)

      keys = stats.index({ entry_id__eq: @entry_id }).to_h { |s| [s.key, s.value] }
      expect(keys["label_config_issue.count"]).to eq("1")
      expect(keys["label_config_issue.unknown_category.count"]).to eq("1")
      expect(keys["orphan_category.count"]).to eq("1")
    end

    it "refreshes every entry in a batch" do
      second_entry = entries.create(
        project_id: @project_id, dataset_id: @dataset_id, status: "pending", wf_step: "start"
      )
      create_annotation(category: "bird")
      create_annotation(category: "bird", entry_id: second_entry)
      move_to(@v2)

      run_job(generation: generation)

      [@entry_id, second_entry].each do |entry_id|
        keys = stats.index({ entry_id__eq: entry_id }).to_h { |s| [s.key, s.value] }
        expect(keys["label_config_issue.count"]).to eq("1")
        expect(keys["label_config_issue.unknown_category.count"]).to eq("1")
        expect(keys["orphan_category.count"]).to eq("1")
      end
    end

    it "completes and flags an annotation whose value has the wrong type with format constraints" do
      annotation_id = annotations.create(
        project_id: @project_id,
        dataset_id: @dataset_id,
        entry_id: @entry_id,
        shape_type: "tool",
        category: "cat",
        properties: { "p" => "abc" },
        shape_args: {},
        created_by_email: "system@example.com"
      )
      v3 = versions.create(
        dataset_id: @dataset_id,
        version: 3,
        labeling_configuration: config(
          values: [{ "id" => "cat" }],
          properties: [{ "id" => "p", "type" => "integer", "format" => { "minimum" => 0 } }]
        )
      )
      move_to(v3)

      expect { run_job(generation: generation, version_id: v3) }.not_to raise_error

      columns = check_columns(annotation_id)
      expect(columns[:label_config_checked_version_id]).to eq(v3)
      expect(columns[:label_config_has_errors]).to be(true)
      expect(JSON.parse(columns[:label_config_issues].to_json).map { |i| i["code"] }).to eq(["type_mismatch"])
    end

    it "writes a history row for a re-stamp" do
      annotation_id = create_annotation(category: "cat")
      move_to(@v2)

      run_job(generation: generation)

      rows = annotations.client { |db| db[:annotation_changes].where(annotation_id: annotation_id).all }
      expect(rows.map { |row| row[:op] }).to include("updated")
    end

    it "writes the re-stamp history row as a list of changes" do
      annotation_id = create_annotation(category: "cat")
      move_to(@v2)

      run_job(generation: generation)

      rows = annotations.client { |db| db[:annotation_changes].where(annotation_id: annotation_id).all }
      updated = rows.find { |row| row[:op] == "updated" }
      expect(JSON.parse(updated[:changes].to_json)).to eq([["~", "label_config_version_id", @v1, @v2]])
    end

    it "does not write unchanged rows on a second run" do
      annotation_id = create_annotation(category: "cat")
      move_to(@v2)
      current_generation = generation

      run_job(generation: current_generation)
      after_first = check_columns(annotation_id)

      run_job(generation: current_generation)
      after_second = check_columns(annotation_id)

      expect(after_second[:updated_at]).to eq(after_first[:updated_at])
      expect(after_second[:version]).to eq(after_first[:version])
    end

    it "sweeps in several batches with a small time limit" do
      stub_sweep_settings(batch_size: 200, batch_time_ms: 0, batch_chunk_size: 1)
      5.times { create_annotation(category: "cat") }
      move_to(@v2)

      calls = 0
      allow_any_instance_of(Annotation::Repository).to receive(:sweep_batch).and_wrap_original do |original, **kwargs|
        calls += 1
        original.call(**kwargs)
      end

      run_job(generation: generation)

      expect(calls).to be > 1
      expect(annotations.client { |db| db[:annotations].where(label_config_checked_version_id: @v2).count }).to eq(5)
    end
  end

  describe "batch size adaptation" do
    it "halves the next batch after a slow one and grows it back after a fast one" do
      stub_sweep_settings(batch_size: 8, batch_time_ms: 200)
      job = build_job(generation: 0)
      job.instance_variable_set(:@current_batch_size, 8)

      job.send(:adapt_batch_size, 300)
      expect(job.instance_variable_get(:@current_batch_size)).to eq(4)

      job.send(:adapt_batch_size, 100)
      expect(job.instance_variable_get(:@current_batch_size)).to eq(8)

      3.times { job.send(:adapt_batch_size, 300) }
      expect(job.instance_variable_get(:@current_batch_size)).to eq(1)
    end

    it "shrinks the next batch after a slow one and still checks every annotation" do
      stub_sweep_settings(batch_size: 8, batch_time_ms: 0, batch_chunk_size: 1)
      5.times { create_annotation(category: "cat") }
      move_to(@v2)

      job = build_job(generation: generation)
      sizes = []
      allow(job).to receive(:lock_batch).and_wrap_original do |original, cursor|
        sizes << job.instance_variable_get(:@current_batch_size)
        original.call(cursor)
      end

      job.run { |*| }

      expect(sizes.first).to eq(8)
      expect(sizes[1]).to be < sizes.first
      expect(annotations.client { |db| db[:annotations].where(label_config_checked_version_id: @v2).count }).to eq(5)
    end
  end

  describe "generation changes" do
    it "stops and leaves syncing_stats alone when the generation changed before the first read" do
      annotation_id = create_annotation(category: "cat")
      move_to(@v2)
      stale_generation = generation
      move_to(@v2)

      run_job(generation: stale_generation)

      expect(datasets.find!(@dataset_id).syncing_stats).to be(true)
      # The stale sweep wrote nothing: the annotation is still checked against v1.
      expect(check_columns(annotation_id)[:label_config_checked_version_id]).to eq(@v1)
    end

    it "writes nothing when the generation changes after the batch locks" do
      annotation_id = create_annotation(category: "cat")
      move_to(@v2)

      job = build_job(generation: generation)
      # First read (before the loop) sees the current generation; the re-read
      # after the batch locks sees a changed one.
      allow(job).to receive(:generation_current?).and_return(true, false)

      job.run { |*| }

      expect(check_columns(annotation_id)[:label_config_checked_version_id]).to eq(@v1)
    end

    it "leaves only the last sweep running for A -> B -> A" do
      create_annotation(category: "cat")
      move_to(@v2)
      gen_b = generation
      move_to(@v1)
      gen_a = generation

      run_job(generation: gen_b, version_id: @v2)
      expect(datasets.find!(@dataset_id).syncing_stats).to be(true)

      run_job(generation: gen_a, version_id: @v1)
      expect(datasets.find!(@dataset_id).syncing_stats).to be(false)
    end
  end

  describe "retries" do
    it "retries a batch on a 40P01 deadlock" do
      create_annotation(category: "cat")
      move_to(@v2)

      job = build_job(generation: generation)
      attempts = 0
      allow_any_instance_of(Annotation::Repository).to receive(:sweep_write).and_wrap_original do |original, changes|
        attempts += 1
        raise deadlock_error if attempts == 1

        original.call(changes)
      end

      job.run { |*| }

      expect(attempts).to eq(2)
    end

    it "reads the SQLSTATE from the wrapped PG error" do
      job = build_job(generation: 0)
      result = double
      allow(result).to receive(:error_field).and_return("40P01")
      wrapped = double(result: result)
      error = Sequel::SerializationFailure.new("deadlock detected")
      allow(error).to receive(:wrapped_exception).and_return(wrapped)

      expect(job.send(:sqlstate, error)).to eq("40P01")
    end

    it "does not retry a 40001 serialization failure" do
      create_annotation(category: "cat")
      move_to(@v2)

      job = build_job(generation: generation)
      attempts = 0
      allow_any_instance_of(Annotation::Repository).to receive(:sweep_write).and_wrap_original do |_original, _changes|
        attempts += 1
        raise serialization_error
      end

      commands = []
      job.run { |command, **opts| commands << [command, opts] }

      expect(attempts).to eq(1)
      expect(commands.map(&:first)).to include(:error)
    end
  end

  def deadlock_error
    serialization_error("40P01")
  end

  def serialization_error(sqlstate = "40001")
    result = double
    allow(result).to receive(:error_field).and_return(sqlstate)
    wrapped = double(result: result)
    error = Sequel::SerializationFailure.new("serialization failure")
    allow(error).to receive(:wrapped_exception).and_return(wrapped)
    error
  end
end

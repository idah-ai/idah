# frozen_string_literal: true

require "spec_helper"
require "timeout"

# The sweep job's locking, on real connections (not the rolled-back spec
# transaction): a batch locks its annotations FOR UPDATE in id order, then their
# entries FOR NO KEY UPDATE, then writes. These specs run a real sweep against a
# real save, a real lock holder and the real deletes, and check that none of them
# deadlocks (40P01) and that the save's write survives.
RSpec.describe "LabelConfig::SweepJob concurrency" do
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
    @project_id = projects.create(name: "Sweep concurrency", created_by_email: "system@example.com", organization_id: 1)
    @dataset_id = datasets.create(
      project_id: @project_id,
      modality: "image",
      labels: [],
      labeling_configuration: config(values: [{ "id" => "cat" }, { "id" => "dog" }]),
      workflow_configuration: {}
    )
    @v1 = datasets.find!(@dataset_id).label_config_version_id
    @entry_id = entries.create(
      project_id: @project_id, dataset_id: @dataset_id, status: "pending", wf_step: "start"
    )
    @v2 = versions.create(
      dataset_id: @dataset_id,
      version: 2,
      labeling_configuration: config(values: [{ "id" => "cat" }, { "id" => "dog" }])
    )
  end

  after do
    projects.delete!(@project_id) if @project_id && projects.find(@project_id)
    annotations.client { |db| db[:jobs].delete }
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

  def create_annotation(category:, entry_id: @entry_id)
    annotations.create(
      project_id: @project_id,
      dataset_id: @dataset_id,
      entry_id: entry_id,
      shape_type: "tool",
      category: category,
      properties: {},
      shape_args: {},
      created_by_email: "system@example.com"
    )
  end

  def move_to(version_id)
    LabelConfigVersion::Service.new(system).move_dataset(@dataset_id, version_id, via: "apply")
  end

  def generation
    datasets.label_config_generation(@dataset_id)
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
        .select(:label_config_version_id, :label_config_checked_version_id, :updated_at).first
    end
  end

  # Wait until some backend is blocked on a lock.
  def wait_for_lock
    Timeout.timeout(5) do
      loop do
        waiting = annotations.client do |db|
          db[:pg_stat_activity]
            .where(wait_event_type: "Lock")
            .exclude(pid: db.get(Sequel.lit("pg_backend_pid()")))
            .count
        end
        break if waiting.positive?

        sleep 0.01
      end
    end
  end

  # Hold a transaction that locks the annotation (and, through the trigger, the
  # entry, dataset and project) while the delete block runs in another thread.
  def delete_while_annotation_held(annotation_id, &delete_block)
    locked = Queue.new
    release = Queue.new

    holder = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].where(id: annotation_id).update(category: "dog")
          locked << true
          Timeout.timeout(5) { release.pop }
        end
      end
    end
    Timeout.timeout(5) { locked.pop }

    delete = Thread.new(&delete_block)
    wait_for_lock
    release << true

    delete.value
    holder.value
  end

  # Hold a real sweep batch (its annotations FOR UPDATE in id order, then their
  # entries FOR NO KEY UPDATE) while the delete block runs in another thread. The
  # batch is paused inside `sweep_write`, after it has taken its locks and before
  # it writes, so the delete meets exactly the locks a real batch holds.
  def delete_while_sweep_batch_held(&delete_block)
    locked = Queue.new
    release = Queue.new

    allow_any_instance_of(Annotation::Repository).to receive(:sweep_write).and_wrap_original do |original, changes|
      locked << true
      Timeout.timeout(5) { release.pop }
      original.call(changes)
    end

    sweep = Thread.new { run_job(generation: generation) }
    Timeout.timeout(5) { locked.pop }

    delete = Thread.new(&delete_block)
    wait_for_lock
    release << true

    delete.value
    sweep.value
  end

  it "moves updated_at for written rows" do
    annotation_id = create_annotation(category: "cat")
    before = check_columns(annotation_id)[:updated_at]
    move_to(@v2)

    run_job(generation: generation)

    expect(check_columns(annotation_id)[:updated_at]).to be > before
  end

  it "lets a save holding its annotation complete while a batch runs over the same entry" do
    saved = create_annotation(category: "cat")
    create_annotation(category: "cat")
    move_to(@v2)

    locked = Queue.new
    release = Queue.new

    save = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].where(id: saved).for_update.first
          locked << true
          Timeout.timeout(5) { release.pop }
          db[:annotations].where(id: saved).update(category: "dog")
        end
      end
    end
    Timeout.timeout(5) { locked.pop }

    sweep = Thread.new { run_job(generation: generation) }
    wait_for_lock
    release << true

    save.value
    sweep.value

    expect(annotations.find!(saved).category).to eq("dog")
    expect(check_columns(saved)[:label_config_checked_version_id]).to eq(@v2)
  end

  it "waits for a lock held by a transaction that writes nothing, then checks the row" do
    annotation_id = create_annotation(category: "cat")
    move_to(@v2)

    locked = Queue.new
    release = Queue.new

    holder = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].where(id: annotation_id).for_update.first
          locked << true
          Timeout.timeout(5) { release.pop }
          # writes nothing
        end
      end
    end
    Timeout.timeout(5) { locked.pop }

    sweep = Thread.new { run_job(generation: generation) }
    wait_for_lock
    release << true

    holder.value
    sweep.value

    expect(check_columns(annotation_id)[:label_config_checked_version_id]).to eq(@v2)
  end

  it "fails the batch when a lock is held longer than lock_timeout" do
    stub_sweep_settings(lock_timeout_ms: 100)
    annotation_id = create_annotation(category: "cat")
    move_to(@v2)

    locked = Queue.new
    release = Queue.new

    holder = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].where(id: annotation_id).for_update.first
          locked << true
          Timeout.timeout(5) { release.pop }
        end
      end
    end
    Timeout.timeout(5) { locked.pop }

    commands = run_job(generation: generation)

    release << true
    holder.value

    error = commands.find { |command, _| command == :error }
    expect(error).not_to be_nil
    expect(error.last[:error]).to be_a(Sequel::DatabaseLockTimeout)
  end

  it "deletes an entry while a save holds its annotation, without a deadlock" do
    annotation_id = create_annotation(category: "cat")

    delete_while_annotation_held(annotation_id) { Entry::Service.new(system).delete(@entry_id) }

    expect(entries.find(@entry_id)).to be_nil
  end

  it "deletes a dataset while a save holds its annotation, without a deadlock" do
    annotation_id = create_annotation(category: "cat")

    delete_while_annotation_held(annotation_id) { Dataset::Service.new(system).delete(@dataset_id) }

    expect(datasets.find(@dataset_id)).to be_nil
  end

  it "deletes a project while a save holds its annotation, without a deadlock" do
    annotation_id = create_annotation(category: "cat")

    delete_while_annotation_held(annotation_id) { Project::Service.new(system).delete(@project_id) }

    expect(projects.find(@project_id)).to be_nil
  end

  it "deletes an entry while a sweep batch holds its annotations, without a deadlock" do
    create_annotation(category: "cat")
    move_to(@v2)

    delete_while_sweep_batch_held { Entry::Service.new(system).delete(@entry_id) }

    expect(entries.find(@entry_id)).to be_nil
  end

  it "deletes a dataset while a sweep batch holds its annotations, without a deadlock" do
    create_annotation(category: "cat")
    move_to(@v2)

    delete_while_sweep_batch_held { Dataset::Service.new(system).delete(@dataset_id) }

    expect(datasets.find(@dataset_id)).to be_nil
  end

  it "deletes a project while a sweep batch holds its annotations, without a deadlock" do
    create_annotation(category: "cat")
    move_to(@v2)

    delete_while_sweep_batch_held { Project::Service.new(system).delete(@project_id) }

    expect(projects.find(@project_id)).to be_nil
  end

  it "keeps the save's issue keys when a full recompute runs alongside it" do
    annotation_id = create_annotation(category: "cat")
    move_to(@v2)

    saved = Queue.new
    release = Queue.new

    save = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].where(id: annotation_id).update(
            category: "bird",
            label_config_checked_version_id: @v2,
            label_config_has_errors: true,
            label_config_issues: Sequel.pg_jsonb(
              [{ "code" => "unknown_category", "severity" => "error", "path" => "category" }]
            )
          )
          LabelConfig::IssueStats.upsert(db, @entry_id)
          saved << true
          Timeout.timeout(5) { release.pop }
        end
      end
    end
    Timeout.timeout(5) { saved.pop }

    recompute = Thread.new { EntryStats::Recompute.call(@entry_id) }
    wait_for_lock
    release << true

    save.value
    recompute.value

    keys = stats.index({ entry_id__eq: @entry_id }).to_h { |s| [s.key, s.value] }
    expect(keys["label_config_issue.count"]).to eq("1")
  end
end

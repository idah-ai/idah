# frozen_string_literal: true

require "spec_helper"
require "timeout"

# An annotation save validates against the dataset's current version, then
# re-reads it after its write: the write fires the cascade trigger, which holds
# the dataset row until commit, so a move that commits while the save runs is
# seen by the re-read and the annotation is re-checked against it. These specs
# run a real save against a real move on real connections (not the rolled-back
# spec transaction), modelled on entry_category_count_concurrency_spec.rb.
RSpec.describe "annotation label config check concurrency" do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }
  let(:annotations) { Annotation::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }

  def config(values: [], properties: [], tool: "tool")
    { tool => { "values" => values, "properties" => properties } }
  end

  before do
    @project_id = projects.create(
      name: "Check concurrency", created_by_email: "system@example.com", organization_id: 1
    )
    @dataset_id = datasets.create(
      project_id: @project_id,
      modality: "image",
      labels: [],
      labeling_configuration: config(values: [{ "id" => "cat" }, { "id" => "dog" }]),
      workflow_configuration: {}
    )
    @v1_id = datasets.find!(@dataset_id).label_config_version_id
    @entry_id = entries.create(
      project_id: @project_id, dataset_id: @dataset_id, status: "pending", wf_step: "start"
    )
    @annotation_id = annotations.create(
      project_id: @project_id,
      dataset_id: @dataset_id,
      entry_id: @entry_id,
      shape_type: "tool",
      category: "cat",
      properties: {},
      shape_args: {},
      created_by_email: "system@example.com"
    )
    # The target version the move points at, created up front so the mover only
    # updates the dataset pointer.
    @v2_id = versions.create(
      dataset_id: @dataset_id,
      version: 2,
      labeling_configuration: config(values: [{ "id" => "cat" }, { "id" => "dog" }])
    )
  end

  after do
    projects.delete!(@project_id) if @project_id
  end

  # Commits a dataset move while a save is in flight: the mover holds the
  # dataset row (uncommitted), the save reads the old version, then blocks on the
  # trigger's update of the dataset row; the mover commits, and the save
  # re-reads the new version.
  def save_during_move
    moved = Queue.new
    release = Queue.new

    mover = Thread.new do
      datasets.client do |db|
        db.transaction do
          db[:datasets].where(id: @dataset_id).update(
            label_config_version_id: @v2_id,
            label_config_generation: Sequel[:label_config_generation] + 1
          )
          moved << true
          Timeout.timeout(5) { release.pop }
        end
      end
    end
    Timeout.timeout(5) { moved.pop }

    saver = Thread.new do
      annotations.update(@annotation_id, { category: "dog" })
    end

    # Wait until the save blocks on the mover's lock on the dataset row. By then
    # it has already read the old version and is inside its write.
    Timeout.timeout(5) do
      loop do
        waiting = datasets.client do |db|
          db[:pg_stat_activity]
            .where(wait_event_type: "Lock")
            .exclude(pid: db.get(Sequel.lit("pg_backend_pid()")))
            .count
        end
        break if waiting.positive?

        sleep 0.01
      end
    end

    release << true
    mover.value
    saver.value
  ensure
    release << true if release
    mover&.join
    saver&.join
  end

  def check_columns
    annotations.client do |db|
      db[:annotations]
        .where(id: @annotation_id)
        .select(:label_config_version_id, :label_config_checked_version_id).first
    end
  end

  it "checks a save against the new version when a move commits while it runs" do
    save_during_move

    columns = check_columns
    expect(columns[:label_config_checked_version_id]).to eq(@v2_id)
    expect(columns[:label_config_version_id]).to eq(@v2_id)
  end

  it "records exactly one history row with the final stamp for a save that hits the re-check" do
    save_during_move

    rows = annotations.client do |db|
      db[:annotation_changes].where(annotation_id: @annotation_id).order(:version).all
    end
    expect(rows.map { |row| row[:version] }).to eq([1, 2])

    changes = JSON.parse(rows.last[:changes].to_json)
    expect(changes).to include(["~", "category", "cat", "dog"])
    expect(changes).to include(["~", "label_config_version_id", @v1_id, @v2_id])
  end
end

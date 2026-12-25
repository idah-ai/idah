# frozen_string_literal: true

require "spec_helper"
require "timeout"

# An apply over several datasets locks every target dataset (`ORDER BY id FOR
# UPDATE`) before writing any of them. Locking and moving one dataset at a time
# deadlocks with a save: each dataset write touches the project row through the
# triggers, so the apply would hold the project row while waiting for the next
# dataset, which a save holds while waiting for the project row. This spec runs
# a real apply against a real save holding the second dataset, on real
# connections (not the rolled-back spec transaction), and checks it finishes.
RSpec.describe "label config version apply concurrency" do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }
  let(:annotations) { Annotation::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Service.new(system) }

  let(:valid_config) { { "tool" => { "values" => [], "properties" => [] } } }

  before do
    @project_id = projects.create(
      name: "Apply concurrency", created_by_email: "system@example.com", organization_id: 1
    )
    @dataset_a = datasets.create(
      project_id: @project_id,
      name: "A",
      modality: "image",
      labels: [],
      labeling_configuration: {},
      workflow_configuration: {}
    )
    @dataset_b = datasets.create(
      project_id: @project_id,
      name: "B",
      modality: "image",
      labels: [],
      labeling_configuration: {},
      workflow_configuration: {}
    )
    @entry_b = entries.create(
      project_id: @project_id, dataset_id: @dataset_b, status: "pending", wf_step: "start"
    )
    @template_id = templates.create(
      organization_id: 1,
      name: "T",
      modality: "image",
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
    @version_id = versions.create_template_version(@template_id, valid_config)
  end

  after do
    projects.delete!(@project_id) if @project_id
    # Templates are organization-scoped, so deleting the project does not
    # remove the one this spec created. Its versions are ON DELETE RESTRICT, so
    # drop them first, then the template.
    if @template_id
      templates.client { |db| db[:label_config_versions].where(template_id: @template_id).delete }
      templates.delete!(@template_id)
    end
    # The apply queues a sweep job on a real connection (the spec transaction is
    # not used here), so it is not rolled back. Drop it so it does not leak into
    # the jobs specs.
    templates.client { |db| db[:jobs].delete }
  end

  it "applies over two datasets while a save holds the second, without deadlocking" do
    save_written = Queue.new
    release_save = Queue.new

    # A save in B: inserting an annotation updates the entry, then the dataset
    # (B), then the project through the triggers, holding all three until commit.
    save = Thread.new do
      annotations.client do |db|
        db.transaction do
          db[:annotations].insert(
            project_id: @project_id,
            dataset_id: @dataset_b,
            entry_id: @entry_b,
            category: "car",
            shape_type: "image:box",
            shape_args: Sequel.pg_jsonb({}),
            created_by_email: "system@example.com"
          )
          save_written << true
          Timeout.timeout(5) { release_save.pop }
        end
      end
    end
    Timeout.timeout(5) { save_written.pop }

    apply = Thread.new do
      versions.apply(@version_id, [{ id: @dataset_a }, { id: @dataset_b }])
    end

    # Wait until the apply is blocked on the save's lock on B.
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

    release_save << true
    save.value
    apply.value

    expect(datasets.find!(@dataset_a).label_config_version_id).to eq(@version_id)
    expect(datasets.find!(@dataset_b).label_config_version_id).to eq(@version_id)
  ensure
    release_save << true if release_save
    save&.join
    apply&.join
  end
end

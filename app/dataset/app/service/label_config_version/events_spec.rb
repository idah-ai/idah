# frozen_string_literal: true

require "spec_helper"

# The audit events for label configuration versions: `created` (a version an
# actor writes) and `applied` (a dataset an actor points at a version). Both
# carry the owner, the version number and, for a move, the previous version.
# A write with no actor (the backfill, a rake task, the system context) and a
# save that changes nothing publish nothing.
RSpec.describe "label config version events", database: true, as: :admin do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:templates) { LabelConfigTemplate::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Repository.new(system) }

  subject { LabelConfigVersion::Service.new(current_auth_context) }

  # A config that passes the schema (each tool needs `values` and `properties`).
  def config(categories: [], tool: "tool")
    { tool => { "values" => categories, "properties" => [] } }
  end

  # Capture the resource events published during the block.
  def capture_events
    events = []
    allow(Verse).to receive(:publish_resource_event) { |**args| events << args }
    yield
    events
  end

  def label_config_events(events)
    events.select { |event| event[:resource_type] == Resource::Dataset::LabelConfigVersions }
  end

  def event_named(events, name)
    label_config_events(events).find { |event| event[:event] == name }
  end

  # A `Dataset::Service` whose creation permission is stubbed (the admin context
  # is not a project member).
  def dataset_service
    service = Dataset::Service.new(current_auth_context)
    allow(service).to receive(:authorize_creation).and_return(true)
    service
  end

  def create_dataset(config)
    record = deserialize(
      data: {
        type: "datasets",
        attributes: {
          modality: "video", labels: [], labeling_configuration: config, workflow_configuration: {}
        },
        relationships: { project: { data: { type: "projects", id: project_id } } }
      }
    )
    dataset_service.create(record)
  end

  let!(:project_id) do
    projects.create(name: "Events", organization_id: 1, created_by_email: "system@example.com")
  end

  let(:dataset_id) do
    datasets.create(
      project_id: project_id,
      modality: "video",
      labels: [],
      workflow_configuration: {},
      labeling_configuration: config(categories: [{ "id" => "cat" }])
    )
  end

  let(:template_id) do
    templates.create(
      organization_id: 1,
      name: "Vehicles",
      modality: "video",
      labeling_configuration: {},
      created_by_id: 1,
      updated_by_id: 1
    ).to_i
  end

  describe "created" do
    it "publishes for a dataset save" do
      base = datasets.find!(dataset_id).label_config_version_id
      events = capture_events do
        subject.save_dataset_version(dataset_id, base, config(categories: [{ "id" => "dog" }]))
      end

      created = event_named(events, "created")
      expect(created[:resource_id]).to eq(datasets.find!(dataset_id).label_config_version_id)
      expect(created[:payload][:metadata]).to include(
        organization_id: 1, project_id: project_id, dataset_id: dataset_id, version: 2, actor_account_id: 1
      )
    end

    it "publishes for a template save" do
      base = subject.create_template_version(template_id, config)
      events = capture_events do
        subject.save_template_version(template_id, base, config(categories: [{ "id" => "cat" }]))
      end

      created = event_named(events, "created")
      expect(created[:resource_id]).to eq(templates.find!(template_id).latest_version_id)
      expect(created[:payload][:metadata]).to include(
        organization_id: 1, template_id: template_id, template_name: "Vehicles", version: 2, actor_account_id: 1
      )
    end

    it "publishes for a new template's version 1" do
      events = capture_events { subject.create_template_version(template_id, config) }

      created = event_named(events, "created")
      expect(created[:payload][:metadata]).to include(
        organization_id: 1, template_id: template_id, template_name: "Vehicles", version: 1
      )
    end

    it "publishes for a new dataset created with its own config" do
      events = capture_events { create_dataset(config(categories: [{ "id" => "cat" }])) }

      created = event_named(events, "created")
      expect(created[:payload][:metadata]).to include(
        organization_id: 1, project_id: project_id, version: 1
      )
    end

    it "publishes for the copy a duplicate with labels makes" do
      events = capture_events { dataset_service.duplicate(dataset_id, with_labels: true) }

      created = event_named(events, "created")
      expect(created[:payload][:metadata]).to include(
        organization_id: 1, project_id: project_id, version: 1
      )
    end
  end

  describe "applied" do
    it "publishes for a save (via save)" do
      base = datasets.find!(dataset_id).label_config_version_id
      events = capture_events do
        subject.save_dataset_version(dataset_id, base, config(categories: [{ "id" => "dog" }]))
      end

      applied = event_named(events, "applied")
      expect(applied[:resource_id]).to eq(datasets.find!(dataset_id).label_config_version_id)
      expect(applied[:payload][:metadata]).to include(
        organization_id: 1,
        project_id: project_id,
        dataset_id: dataset_id,
        version: 2,
        previous_version_id: base,
        previous_version: 1,
        via: "save",
        actor_account_id: 1
      )
    end

    it "publishes for an apply (via apply)" do
      version_id = subject.create_template_version(template_id, config(categories: [{ "id" => "cat" }]))
      events = capture_events { subject.apply(version_id, [{ id: dataset_id }]) }

      applied = event_named(events, "applied")
      expect(applied[:resource_id]).to eq(version_id)
      expect(applied[:payload][:metadata]).to include(
        organization_id: 1,
        project_id: project_id,
        dataset_id: dataset_id,
        version: 1,
        template_id: template_id,
        template_name: "Vehicles",
        via: "apply"
      )
    end

    it "publishes for choosing a template on edit (via template_selected)" do
      subject.create_template_version(template_id, config(categories: [{ "id" => "cat" }]))
      base = datasets.find!(dataset_id).label_config_version_id
      events = capture_events do
        subject.apply_dataset_config_input(dataset_id, template_id: template_id, config: nil, base_version_id: base)
      end

      applied = event_named(events, "applied")
      expect(applied[:payload][:metadata]).to include(
        via: "template_selected", template_id: template_id, template_name: "Vehicles"
      )
    end

    it "publishes for a new dataset (via dataset_created)" do
      events = capture_events { create_dataset(config(categories: [{ "id" => "cat" }])) }

      applied = event_named(events, "applied")
      expect(applied[:payload][:metadata]).to include(
        organization_id: 1,
        project_id: project_id,
        version: 1,
        previous_version_id: nil,
        previous_version: nil,
        via: "dataset_created"
      )
    end

    it "publishes for a duplicate (via duplicated)" do
      events = capture_events { dataset_service.duplicate(dataset_id, with_labels: true) }

      applied = event_named(events, "applied")
      expect(applied[:payload][:metadata]).to include(
        via: "duplicated", previous_version_id: nil, previous_version: nil
      )
    end
  end

  describe "no event" do
    it "publishes nothing for an identical save" do
      base = datasets.find!(dataset_id).label_config_version_id
      current = versions.find!(base).labeling_configuration
      events = capture_events { subject.save_dataset_version(dataset_id, base, current) }

      expect(label_config_events(events)).to be_empty
    end

    it "publishes nothing for a save that fails and rolls back" do
      events = capture_events do
        expect { subject.save_dataset_version(dataset_id, "stale", config) }
          .to raise_error(Verse::Error::ValidationFailed)
      end

      expect(label_config_events(events)).to be_empty
    end

    it "publishes nothing when the surrounding transaction rolls back" do
      # In production the event is dispatched on commit; a rollback drops it.
      Verse::Event::Dispatcher.event_mode = :on_commit
      events = []
      allow(Verse).to receive(:publish_resource_event) { |**args| events << args }

      base = datasets.find!(dataset_id).label_config_version_id
      datasets.client do |db|
        db.transaction(rollback: :always) do
          subject.save_dataset_version(dataset_id, base, config(categories: [{ "id" => "dog" }]))
        end
      end

      expect(label_config_events(events)).to be_empty
    ensure
      Verse::Event::Dispatcher.event_mode = :immediate
    end

    it "publishes nothing for a system-context write" do
      system_service = LabelConfigVersion::Service.new(system)
      base = datasets.find!(dataset_id).label_config_version_id
      events = capture_events do
        system_service.save_dataset_version(dataset_id, base, config(categories: [{ "id" => "dog" }]))
      end

      expect(label_config_events(events)).to be_empty
    end
  end
end

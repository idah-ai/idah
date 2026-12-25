# frozen_string_literal: true

require "spec_helper"

RSpec.describe Annotation::Repository, database: true do
  let(:admin) { Verse::Spec.users.fetch(:admin) }
  let(:auth_context) do
    Verse::Auth::Context.from_role(
      admin[:role],
      custom_scopes: admin[:scopes],
      metadata: admin[:user_data]
    )
  end

  subject { described_class.new(auth_context) }

  let(:system_context) { Verse::Auth::Context[:system] }
  let(:project_repo) { Project::Repository.new(system_context) }
  let(:dataset_repo) { Dataset::Repository.new(system_context) }
  let(:entry_repo) { Entry::Repository.new(system_context) }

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

  let!(:annotation_id) do
    subject.create(
      project_id:,
      dataset_id:,
      entry_id:,
      shape_type: "mask",
      shape_args: { x: 10, y: 20, width: 30, height: 40 },
      category: "cat",
      properties: { label: "cat" },
      created_by_email: "user@example.com"
    )
  end

  describe "display references" do
    def draw(category, metadata = {})
      subject.create(
        project_id:,
        dataset_id:,
        entry_id:,
        shape_type: "idah-video:polygon",
        category:,
        metadata:,
        shape_args: {},
        created_by_email: "user@example.com"
      )
    end

    def metadata(id)
      subject.client { |db| db[:annotations].where(id:).get(:metadata).to_h }
    end

    it "numbers only manifest drawables on create, category updates and backfill" do
      modalities = %w[idah-image idah-video].map do |id|
        { id:, shapes: { curve: {} }, tagging: { marker: {} }, system_shapes: { generated: {} } }
      end
      plugin = instance_double(PluginSystem::Plugin, modalities:)
      allow(PluginSystem.registry).to receive(:plugins).and_return({ "test" => plugin })
      attrs = { project_id:, dataset_id:, entry_id:, category: "car", shape_args: {},
                created_by_email: "user@example.com" }
      excluded = %w[idah-video:marker idah-video:generated idah-video:unknown entry:root].map do |type|
        subject.create(attrs.merge(shape_type: type))
      end
      image = subject.create(attrs.merge(shape_type: "idah-image:curve"))
      video = subject.create(attrs.merge(shape_type: "idah-video:curve"))
      expect(metadata(image)).to eq("display_numbers" => { "car" => 1 })
      expect(metadata(video)).to include("display_numbers" => { "car" => 2 }, "display_group_numbers" => { "car" => 1 })
      excluded.each { |id| expect(metadata(id)).to be_empty }
      subject.client { |db| db[:annotations].where(id: video).update(metadata: nil) }
      subject.transaction { subject.display_number_allocator(entry_id) }
      subject.update!(video, { category: "truck" })
      expect(metadata(video)["display_numbers"]).to eq("car" => 2, "truck" => 1)
      expect(metadata(video)["display_group_numbers"]).to eq("car" => 1, "truck" => 1)
      excluded.each { |id| expect(metadata(id)).to be_empty }
    end

    it "reserves each visited category, including after deletion and restore" do
      first = draw("vehicles/car")
      second = draw("vehicles/car", { "display_numbers" => { "vehicles/car" => 99 } })
      subject.update!(second, { category: "vehicles/car/truck" })
      subject.soft_delete(first, deleted_by_email: "user@example.com")
      third = draw("vehicles/car")
      subject.update!(second, { category: "vehicles/car", metadata: { "custom" => true } })
      subject.restore(first)
      expect(metadata(first)["display_numbers"]).to eq("vehicles/car" => 1)
      expect(metadata(second)).to include(
        "custom" => true,
        "display_numbers" => {
          "vehicles/car" => 2, "vehicles/car/truck" => 1
        }
      )
      expect(metadata(third)["display_numbers"]).to eq("vehicles/car" => 3)
    end

    it "backfills historical rows in order and preserves their assignments on reruns" do
      first = draw("car")
      second = draw("car")
      subject.soft_delete(first, deleted_by_email: "user@example.com")
      subject.client do |db|
        db[:annotations].where(id: [first, second]).update(metadata: nil)
      end

      subject.update!(second, { category: "truck" })
      expect(metadata(first)["display_numbers"]).to eq("car" => 1)
      expect(metadata(second)["display_numbers"]).to eq("car" => 2, "truck" => 1)
      subject.transaction { subject.display_number_allocator(entry_id) }
      third = draw("car")
      expect(metadata(third)["display_numbers"]).to eq("car" => 3)
      rows = subject.scoped(:read).where(entry_id:)
      expect { AnnotationDisplayNumbers.verify!(entry_id, rows) }.not_to raise_error
      subject.client do |db|
        db[:annotations].where(id: third).update(metadata: Sequel.pg_jsonb(metadata(first)))
      end
      expect { AnnotationDisplayNumbers.verify!(entry_id, rows) }.to raise_error(/Invalid display_numbers/)
    end

    it "fills already-numbered singleton tracks in creation order, preserving issued groups" do
      first, second, existing = Array.new(3) { draw("car") }
      subject.client do |db|
        [first, second].each do |id|
          old = metadata(id).except("display_group_numbers").merge("display_group_active" => false)
          db[:annotations].where(id:).update(metadata: Sequel.pg_jsonb(old))
        end
      end
      2.times { subject.transaction { subject.display_number_allocator(entry_id) } }
      expect([first, second, existing].map { |id| metadata(id).dig("display_group_numbers", "car") }).to eq([4, 5, 3])
      expect(metadata(first)["display_numbers"]).to eq("car" => 1)
    end

    it "reserves group numbers independently across undo and category changes" do
      root = draw("car")
      expect(metadata(root)["display_group_numbers"]).to eq("car" => 1)
      child = draw("car", { "group_id" => root })
      subject.update!(root, { metadata: { "display_group_active" => false } })
      subject.update!(child, { category: "truck" })
      subject.update!(root, { category: "truck", metadata: { "display_group_active" => true } })
      expect(metadata(root)["display_group_numbers"]).to eq("car" => 1, "truck" => 1)
      expect(metadata(child)["display_group_numbers"]).to eq(metadata(root)["display_group_numbers"])
    end
  end

  describe "#write_shape" do
    it "upserts a Hash value" do
      subject.write_shape(annotation_id, "tile-0x0", { rle: "ABC" })

      rows = subject.client { |db| db[:annotation_shape].where(annotation_id:).all }
      expect(rows.size).to eq(1)
      expect(rows.first[:key]).to eq("tile-0x0")
      expect(rows.first[:value]).to eq({ "rle" => "ABC" })
    end

    it "deletes with a nil value and is idempotent for missing keys" do
      subject.write_shape(annotation_id, "tile-0x0", { rle: "ABC" })
      subject.write_shape(annotation_id, "tile-0x0", nil)

      rows = subject.client { |db| db[:annotation_shape].where(annotation_id:).all }
      expect(rows).to be_empty

      expect { subject.write_shape(annotation_id, "tile-0x0", nil) }.not_to raise_error
    end

    it "rejects a missing key" do
      expect { subject.write_shape(annotation_id, nil, { rle: "A" }) }
        .to raise_error(Verse::Error::ValidationFailed, /key is required/)
      expect { subject.write_shape(annotation_id, "", { rle: "A" }) }
        .to raise_error(Verse::Error::ValidationFailed, /key is required/)
    end

    it "rejects a value that is neither nil nor a Hash" do
      expect { subject.write_shape(annotation_id, "tile-0x0", "not-a-hash") }
        .to raise_error(Verse::Error::ValidationFailed, /value must be null/)
    end

    it "touches updated_at on the parent annotation" do
      before = subject.client { |db| db[:annotations].where(id: annotation_id).get(:updated_at) }

      subject.write_shape(annotation_id, "tile-0x0", { rle: "ABC" })

      after = subject.client { |db| db[:annotations].where(id: annotation_id).get(:updated_at) }
      expect(after).to be > before
    end

    it "publishes an updated event" do
      expect(Verse).to receive(:publish_resource_event).with(
        hash_including(event: "updated", resource_type: "dataset:annotations")
      )
      subject.write_shape(annotation_id, "tile-0x0", { rle: "ABC" })
    end
  end

  describe "#write_shapes" do
    it "writes several rows in one call" do
      subject.write_shapes(
        annotation_id,
        [
          { key: "tile-0x0", value: { rle: "A" } },
          { key: "tile-0x1", value: { rle: "B" } }
        ]
      )

      rows = subject.client { |db| db[:annotation_shape].where(annotation_id:).all }
      expect(rows.size).to eq(2)
    end

    it "repeating the same write changes nothing on the parent" do
      subject.write_shapes(annotation_id, [{ key: "tile-0x0", value: { rle: "A" } }])
      before = subject.client { |db| db[:annotations].where(id: annotation_id).get(:updated_at) }
      sleep 0.01

      subject.write_shapes(annotation_id, [{ key: "tile-0x0", value: { rle: "A" } }])

      after = subject.client { |db| db[:annotations].where(id: annotation_id).get(:updated_at) }
      expect(after).to eq(before)
    end

    it "raises not-found for an unknown annotation" do
      expect { subject.write_shapes(UUIDv7.generate, [{ key: "tile-0x0", value: { rle: "A" } }]) }
        .to raise_error(Verse::Error::RecordNotFound)
    end
  end

  describe "history actor email" do
    let(:change_repo) { AnnotationChange::Repository.new(Verse::Auth::Context[:system]) }

    it "records the caller's email on a normal write" do
      subject.update(annotation_id, { category: "dog" })

      rows = change_repo.index({ annotation_id: }, items_per_page: 10_000)
      updated = rows.find { |r| r.op == "updated" }
      expect(updated.account_id).to eq(1) # admin
      expect(updated.account_email).to eq("admin@example.com")
    end

    it "records a nil email under a system context" do
      system_repo = Annotation::Repository.new(Verse::Auth::Context[:system])
      id = system_repo.create(
        project_id:,
        dataset_id:,
        entry_id:,
        shape_type: "bounding-box",
        shape_args: { x: 1 },
        category: "cat",
        properties: {},
        created_by_email: "system@example.com"
      )

      rows = change_repo.index({ annotation_id: id }, items_per_page: 10_000)
      expect(rows.first.account_id).to be_nil
      expect(rows.first.account_email).to be_nil
    end

    it "takes both id and email from the actor inside with_actor" do
      subject.send(:with_metadata) do
        subject.add_metadata(actor_account_id: 99, actor_account_email: "actor@example.com")
        subject.update(annotation_id, { category: "dog" })
      end

      rows = change_repo.index({ annotation_id: }, items_per_page: 10_000)
      updated = rows.find { |r| r.op == "updated" }
      expect(updated.account_id).to eq(99)
      expect(updated.account_email).to eq("actor@example.com")
    end

    it "records a nil email, not the caller's, when the actor has an id but no email" do
      subject.send(:with_metadata) do
        subject.add_metadata(actor_account_id: 99, actor_account_email: nil)
        subject.update(annotation_id, { category: "dog" })
      end

      rows = change_repo.index({ annotation_id: }, items_per_page: 10_000)
      updated = rows.find { |r| r.op == "updated" }
      expect(updated.account_id).to eq(99)
      expect(updated.account_email).to be_nil
    end
  end

  describe "#soft_delete / #restore" do
    it "publishes exactly one deleted event, with no extra updated" do
      allow(Verse).to receive(:publish_resource_event).and_call_original

      result = subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")
      expect(result).to be_truthy

      expect(Verse).to have_received(:publish_resource_event)
        .with(hash_including(event: "deleted")).once
      expect(Verse).to have_received(:publish_resource_event)
        .with(hash_including(event: "updated")).exactly(0).times
    end

    it "publishes exactly one restored event, with no extra updated" do
      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")
      allow(Verse).to receive(:publish_resource_event).and_call_original

      result = subject.restore(annotation_id)
      expect(result).to be_truthy

      expect(Verse).to have_received(:publish_resource_event)
        .with(hash_including(event: "restored")).once
      expect(Verse).to have_received(:publish_resource_event)
        .with(hash_including(event: "updated")).exactly(0).times
    end

    it "attaches the entry context to the deleted event" do
      allow(Verse).to receive(:publish_resource_event).and_call_original

      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")

      expect(Verse).to have_received(:publish_resource_event).with(
        hash_including(
          event: "deleted",
          payload: hash_including(metadata: hash_including(entry_id:, dataset_id:))
        )
      ).once
    end

    it "attaches the entry context and category to the restored event" do
      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")
      allow(Verse).to receive(:publish_resource_event).and_call_original

      subject.restore(annotation_id)

      expect(Verse).to have_received(:publish_resource_event).with(
        hash_including(
          event: "restored",
          payload: hash_including(metadata: hash_including(entry_id:, dataset_id:, category: "cat"))
        )
      ).once
    end

    # The entry-stats listener skips system shapes (e.g. a done area), so each
    # event says which shape type changed.
    it "attaches the shape type to the deleted and restored events" do
      allow(Verse).to receive(:publish_resource_event).and_call_original

      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")
      subject.restore(annotation_id)

      %w[deleted restored].each do |event|
        expect(Verse).to have_received(:publish_resource_event).with(
          hash_including(event:, payload: hash_including(metadata: hash_including(shape_type: "mask")))
        ).once
      end
    end

    it "attaches the shape type to the updated event" do
      allow(Verse).to receive(:publish_resource_event).and_call_original

      subject.update(annotation_id, { category: "dog" })

      expect(Verse).to have_received(:publish_resource_event).with(
        hash_including(
          event: "updated",
          payload: hash_including(metadata: hash_including(old_category: "cat", shape_type: "mask"))
        )
      ).once
    end

    it "soft_delete twice is a no-op on the second call: no event, unchanged state" do
      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")
      state_after_first = subject.client { |db| db[:annotations].where(id: annotation_id).first }

      allow(Verse).to receive(:publish_resource_event).and_call_original
      result = subject.soft_delete(annotation_id, deleted_by_email: "someone@else.com")
      expect(result).to be(false)

      expect(Verse).not_to have_received(:publish_resource_event)
      state_after_second = subject.client { |db| db[:annotations].where(id: annotation_id).first }
      expect(state_after_second).to eq(state_after_first)
    end

    it "restore on a live annotation is a no-op: no event, unchanged state" do
      state_before = subject.client { |db| db[:annotations].where(id: annotation_id).first }

      allow(Verse).to receive(:publish_resource_event).and_call_original
      result = subject.restore(annotation_id)
      expect(result).to be(false)

      expect(Verse).not_to have_received(:publish_resource_event)
      state_after = subject.client { |db| db[:annotations].where(id: annotation_id).first }
      expect(state_after).to eq(state_before)
    end

    it "raises not-found for an unknown annotation" do
      expect { subject.soft_delete(UUIDv7.generate, deleted_by_email: "x@example.com") }
        .to raise_error(Verse::Error::RecordNotFound)
      expect { subject.restore(UUIDv7.generate) }
        .to raise_error(Verse::Error::RecordNotFound)
    end

    it "rejects writing shapes to a soft-deleted annotation" do
      subject.soft_delete(annotation_id, deleted_by_email: "admin@example.com")

      expect { subject.write_shapes(annotation_id, [{ key: "tile-0x0", value: { rle: "A" } }]) }
        .to raise_error(Verse::Error::ValidationFailed, /deleted annotation/)

      rows = subject.client { |db| db[:annotation_shape].where(annotation_id:).all }
      expect(rows).to be_empty
    end
  end
end

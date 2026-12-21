# frozen_string_literal: true

require "spec_helper"

# The repair migration (20261219000000) wraps history rows the sweep wrote before
# it wrapped its change in a list: `["~", path, old, new]` becomes
# `[["~", path, old, new]]`. Its `down` is a documented no-op.
RSpec.describe "repair sweep history rows migration", database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }

  let!(:project_id) do
    projects.create(name: "Repair", organization_id: 1, created_by_email: "system@example.com")
  end

  let(:migration) do
    Sequel.extension :migration
    path = File.expand_path("../../db/migrations/20261219000000_repair_sweep_history_rows.rb", __dir__)
    Sequel::Migrator.allocate.send(:load_migration_file, path)
  end

  it "wraps flat rows in a list and leaves well-formed rows alone" do
    flat_id = UUIDv7.generate
    wrapped_id = UUIDv7.generate

    projects.client do |db|
      db[:annotation_changes].insert(
        id: flat_id,
        annotation_id: UUIDv7.generate,
        entry_id: UUIDv7.generate,
        project_id: project_id,
        op: "updated",
        version: 2,
        changes: Sequel.pg_jsonb(["~", "label_config_version_id", "old", "new"]),
        changed_at: Time.now.utc
      )
      db[:annotation_changes].insert(
        id: wrapped_id,
        annotation_id: UUIDv7.generate,
        entry_id: UUIDv7.generate,
        project_id: project_id,
        op: "updated",
        version: 2,
        changes: Sequel.pg_jsonb([["~", "label_config_version_id", "old", "new"]]),
        changed_at: Time.now.utc
      )

      migration.apply(db, :up)

      expect(JSON.parse(db[:annotation_changes].where(id: flat_id).get(:changes).to_json))
        .to eq([["~", "label_config_version_id", "old", "new"]])
      expect(JSON.parse(db[:annotation_changes].where(id: wrapped_id).get(:changes).to_json))
        .to eq([["~", "label_config_version_id", "old", "new"]])
    end
  end
end

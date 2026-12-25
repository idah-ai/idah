# frozen_string_literal: true

require "spec_helper"

# The label configuration check runs in `Annotation::Repository#create` and
# `#update` (never in the service), so every write path — API, RPC, restores and
# `duplicate_entries` copies — is checked. These specs drive the repository
# directly and read the four check columns back.
RSpec.describe "annotation label config check", database: true do
  let(:system) { Verse::Auth::Context[:system] }
  let(:projects) { Project::Repository.new(system) }
  let(:datasets) { Dataset::Repository.new(system) }
  let(:entries) { Entry::Repository.new(system) }
  let(:annotations) { Annotation::Repository.new(system) }
  let(:versions) { LabelConfigVersion::Service.new(system) }

  # A config that passes the schema (each tool needs `values` and `properties`).
  def config(values: [], properties: [], tool: "tool")
    { tool => { "values" => values, "properties" => properties } }
  end

  let!(:project_id) do
    projects.create(name: "Check", created_by_email: "system@example.com", organization_id: 1)
  end

  def create_dataset(config_hash)
    datasets.create(
      project_id: project_id,
      modality: "image",
      labels: [],
      labeling_configuration: config_hash,
      workflow_configuration: {}
    )
  end

  def create_entry(dataset_id)
    entries.create(project_id: project_id, dataset_id: dataset_id, status: "pending", wf_step: "start")
  end

  def create_annotation(dataset_id, entry_id, **overrides)
    annotations.create(
      {
        project_id: project_id,
        dataset_id: dataset_id,
        entry_id: entry_id,
        shape_type: "tool",
        category: "cat",
        properties: {},
        shape_args: {},
        created_by_email: "system@example.com"
      }.merge(overrides)
    )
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
          :label_config_has_errors
        ).first
    end
  end

  def issue_codes(annotation_id)
    JSON.parse(check_columns(annotation_id)[:label_config_issues].to_json).map { |issue| issue["code"] }
  end

  def move_dataset(dataset_id, config_hash)
    base = datasets.find!(dataset_id).label_config_version_id
    versions.save_dataset_version(dataset_id, base, config_hash)
  end

  def issue_stats(entry_id)
    annotations.client do |db|
      db[:entry_stats].where(entry_id: entry_id).select_map(%i[key value]).to_h
    end
  end

  # Per issue code: the config, a valid starting state (`valid`), and the change
  # that introduces the issue (`invalid`). `unknown_tool` has no valid state, so
  # its update case just needs a content change.
  def issue_case(code)
    case code
    when "unknown_tool"
      [config(tool: "other"), {}, { category: "dog" }]
    when "unknown_category"
      [config(values: [{ "id" => "cat" }]), {}, { category: "bird" }]
    when "unknown_property"
      [config, {}, { properties: { "nope" => "x" } }]
    when "type_mismatch"
      [config(properties: [{ "id" => "n", "type" => "integer", "format" => {} }]), {}, { properties: { "n" => "abc" } }]
    when "unknown_option"
      [config(
        properties: [{ "id" => "s", "type" => "single-select",
                       "format" => { "options" => [{ "id" => "a" }] } }]
      ), {}, { properties: { "s" => "z" } }]
    when "out_of_range"
      [config(
        properties: [{ "id" => "n", "type" => "integer",
                       "format" => { "minimum" => 0, "maximum" => 10 } }]
      ), {}, { properties: { "n" => 50 } }]
    when "missing_required"
      [config(properties: [{ "id" => "r", "type" => "text", "required" => true, "format" => {} }]),
       { properties: { "r" => "x" } }, { properties: {} }]
    when "hidden_value"
      [config(
        values: [{ "id" => "cat" }, { "id" => "dog" }],
        properties: [{ "id" => "h", "type" => "text", "format" => {},
                       "visibility" => ["eq", [["get", ["category"]], "cat"]] }]
      ),
       {}, { category: "dog", properties: { "h" => "x" } }]
    else
      raise ArgumentError, "unknown issue code: #{code}"
    end
  end

  %w[
    unknown_tool unknown_category unknown_property type_mismatch
    unknown_option out_of_range missing_required hidden_value
  ].each do |code|
    describe code do
      it "is reported through create" do
        cfg, _valid, invalid = issue_case(code)
        dataset_id = create_dataset(cfg)
        entry_id = create_entry(dataset_id)

        id = create_annotation(dataset_id, entry_id, **invalid)

        expect(issue_codes(id)).to include(code)
      end

      it "is reported through update" do
        cfg, valid, invalid = issue_case(code)
        dataset_id = create_dataset(cfg)
        entry_id = create_entry(dataset_id)
        id = create_annotation(dataset_id, entry_id, **valid)

        annotations.update(id, invalid)

        expect(issue_codes(id)).to include(code)
      end
    end
  end

  describe "a wrong-typed value with format constraints" do
    it "accepts the save and flags it instead of raising" do
      dataset_id = create_dataset(
        config(
          values: [{ "id" => "cat" }],
          properties: [{ "id" => "n", "type" => "integer",
                         "format" => { "minimum" => 0, "maximum" => 10, "step" => 2 } }]
        )
      )
      entry_id = create_entry(dataset_id)

      id = nil
      expect {
        id = create_annotation(dataset_id, entry_id, properties: { "n" => "abc" })
      }.not_to raise_error

      columns = check_columns(id)
      expect(columns[:label_config_has_errors]).to be(true)
      expect(issue_codes(id)).to eq(["type_mismatch"])
    end
  end

  describe "issue stats on saves" do
    it "updates the entry's issue stats on a soft delete" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id, category: "bird")

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("1")
      expect(issue_stats(entry_id)["orphan_category.count"]).to eq("1")

      annotations.soft_delete(id, deleted_by_email: "system@example.com")

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("0")
      expect(issue_stats(entry_id)["orphan_category.count"]).to eq("0")
    end

    it "keeps orphan_category.count following unknown_category on a pending entry" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id, category: "cat")

      expect(issue_stats(entry_id)["orphan_category.count"]).to eq("0")

      annotations.update(id, { category: "bird" })
      expect(issue_stats(entry_id)["orphan_category.count"]).to eq("1")
      expect(issue_stats(entry_id)["label_config_issue.unknown_category.count"]).to eq("1")

      annotations.update(id, { category: "cat" })
      expect(issue_stats(entry_id)["orphan_category.count"]).to eq("0")
    end

    it "updates the entry's issue stats on a property-only edit" do
      dataset_id = create_dataset(
        config(
          values: [{ "id" => "cat" }],
          properties: [{ "id" => "n", "type" => "integer", "format" => { "minimum" => 0, "maximum" => 10 } }]
        )
      )
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id, properties: { "n" => 5 })

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("0")

      annotations.update(id, { properties: { "n" => 50 } })

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("1")
      expect(issue_stats(entry_id)["label_config_issue.out_of_range.count"]).to eq("1")
    end

    it "updates the entry's issue stats on a write_shapes re-check" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id, category: "cat")

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("0")

      # Move the dataset to a config where the annotation's category is unknown.
      move_dataset(dataset_id, config(values: [{ "id" => "dog" }]))

      annotations.write_shapes(id, [{ key: "tile", value: { "x" => 1 } }])

      expect(issue_stats(entry_id)["label_config_issue.count"]).to eq("1")
      expect(issue_stats(entry_id)["label_config_issue.unknown_category.count"]).to eq("1")
    end
  end

  describe "the error flag and stamp" do
    it "flags errors, keeps the stamp null, and stores the checked version" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)

      id = create_annotation(dataset_id, entry_id, category: "bird")

      columns = check_columns(id)
      expect(columns[:label_config_has_errors]).to be(true)
      expect(columns[:label_config_version_id]).to be_nil
      expect(columns[:label_config_checked_version_id]).to eq(datasets.find!(dataset_id).label_config_version_id)
    end

    it "stamps the checked version when the state passes" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)

      id = create_annotation(dataset_id, entry_id)

      version_id = datasets.find!(dataset_id).label_config_version_id
      columns = check_columns(id)
      expect(columns[:label_config_has_errors]).to be(false)
      expect(issue_codes(id)).to eq([])
      expect(columns[:label_config_version_id]).to eq(version_id)
      expect(columns[:label_config_checked_version_id]).to eq(version_id)
    end

    it "stamps a warning-only state (hidden_value does not make it invalid)" do
      dataset_id = create_dataset(
        config(
          values: [{ "id" => "cat" }, { "id" => "dog" }],
          properties: [{ "id" => "h", "type" => "text", "format" => {},
                         "visibility" => ["eq", [["get", ["category"]], "cat"]] }]
        )
      )
      entry_id = create_entry(dataset_id)

      id = create_annotation(dataset_id, entry_id, category: "dog", properties: { "h" => "x" })

      version_id = datasets.find!(dataset_id).label_config_version_id
      columns = check_columns(id)
      expect(columns[:label_config_has_errors]).to be(false)
      expect(columns[:label_config_version_id]).to eq(version_id)
      expect(issue_codes(id)).to eq(["hidden_value"])
    end

    it "overwrites check columns passed on create (duplicate_entries copies)" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)

      id = create_annotation(
        dataset_id,
        entry_id,
        label_config_version_id: "00000000-0000-0000-0000-000000000000",
        label_config_checked_version_id: "00000000-0000-0000-0000-000000000000",
        label_config_issues: [{ "code" => "unknown_tool" }],
        label_config_has_errors: true
      )

      version_id = datasets.find!(dataset_id).label_config_version_id
      columns = check_columns(id)
      expect(columns[:label_config_has_errors]).to be(false)
      expect(columns[:label_config_version_id]).to eq(version_id)
      expect(columns[:label_config_checked_version_id]).to eq(version_id)
    end

    it "leaves all four check columns null for a copy of a soft-deleted annotation" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)

      id = create_annotation(dataset_id, entry_id, deleted_at: Time.now.utc, deleted_by_email: "system@example.com")

      columns = check_columns(id)
      expect(columns[:label_config_version_id]).to be_nil
      expect(columns[:label_config_checked_version_id]).to be_nil
      expect(columns[:label_config_issues]).to be_nil
      expect(columns[:label_config_has_errors]).to be_nil
    end
  end

  describe "soft delete and restore" do
    it "does not check a soft delete, but re-checks on restore" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id)

      before = check_columns(id)
      expect(before[:label_config_has_errors]).to be(false)

      # Move the dataset to a config where the annotation's category is unknown.
      move_dataset(dataset_id, config(values: [{ "id" => "dog" }]))
      new_version = datasets.find!(dataset_id).label_config_version_id

      annotations.soft_delete(id, deleted_by_email: "system@example.com")
      after_delete = check_columns(id)
      expect(after_delete[:label_config_checked_version_id]).to eq(before[:label_config_checked_version_id])
      expect(after_delete[:label_config_issues]).to eq(before[:label_config_issues])
      expect(after_delete[:label_config_has_errors]).to eq(before[:label_config_has_errors])

      annotations.restore(id)
      after_restore = check_columns(id)
      expect(after_restore[:label_config_checked_version_id]).to eq(new_version)
      expect(after_restore[:label_config_has_errors]).to be(true)
      expect(issue_codes(id)).to eq(["unknown_category"])
    end
  end

  describe "re-checking a stale annotation" do
    it "checks a no-content-change save against the current version" do
      dataset_id = create_dataset(config(values: [{ "id" => "cat" }]))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id)

      move_dataset(dataset_id, config(values: [{ "id" => "dog" }]))
      new_version = datasets.find!(dataset_id).label_config_version_id

      annotations.update(id, { category: "cat" })

      columns = check_columns(id)
      expect(columns[:label_config_checked_version_id]).to eq(new_version)
      expect(columns[:label_config_has_errors]).to be(true)
      # Only the check columns changed: no version bump, no history row.
      expect(columns[:version]).to eq(1)
      rows = annotations.client { |db| db[:annotation_changes].where(annotation_id: id).count }
      expect(rows).to eq(1)
    end

    it "bumps the version and records a history row when the save newly passes" do
      dataset_id = create_dataset(config(tool: "other"))
      entry_id = create_entry(dataset_id)
      id = create_annotation(dataset_id, entry_id)
      expect(check_columns(id)[:label_config_version_id]).to be_nil

      # Move the dataset to a config the annotation passes.
      move_dataset(dataset_id, config(values: [{ "id" => "cat" }]))
      new_version = datasets.find!(dataset_id).label_config_version_id

      annotations.update(id, { category: "cat" })

      columns = check_columns(id)
      expect(columns[:label_config_version_id]).to eq(new_version)
      expect(columns[:version]).to eq(2)

      rows = annotations.client { |db| db[:annotation_changes].where(annotation_id: id).order(:version).all }
      expect(rows.size).to eq(2)
      changes = JSON.parse(rows.last[:changes].to_json)
      expect(changes).to include(["~", "label_config_version_id", nil, new_version])
    end
  end
end

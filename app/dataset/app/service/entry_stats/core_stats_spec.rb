# frozen_string_literal: true

require "spec_helper"

RSpec.describe EntryStats::CoreStats do
  def make_entry(annotations: [], config: {}, version_id: "v1")
    dataset = instance_double(
      Dataset::Record,
      labeling_configuration: config,
      label_config_version_id: version_id
    )
    instance_double(Entry::Record, dataset: dataset, annotations: annotations)
  end

  def make_annotation(
    category:,
    type: nil,
    deleted: false,
    issues: [],
    has_errors: false,
    checked: "v1"
  )
    instance_double(
      Annotation::Record,
      category: category,
      shape_type: type,
      deleted_at: deleted ? Time.now.utc : nil,
      label_config_issues: issues,
      label_config_has_errors: has_errors,
      label_config_checked_version_id: checked
    )
  end

  def issue(code)
    { code: code, severity: :error, path: "x" }
  end

  describe ".call" do
    it "returns zero counts when there are no annotations" do
      result = described_class.call(make_entry)

      expect(result["annotation.count"]).to eq("0")
      expect(result["label_config_issue.count"]).to eq("0")
      expect(result["label_config_issue.unchecked.count"]).to eq("0")
      expect(result["orphan_category.count"]).to eq("0")
    end

    context "with annotations and no labeling config" do
      it "counts annotations without category stats" do
        annotations = [
          make_annotation(category: "cat"),
          make_annotation(category: "cat"),
          make_annotation(category: "dog")
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["annotation.count"]).to eq("3")
        expect(result.keys.grep(/^category\./)).to be_empty
      end

      it "skips annotations that have no category value" do
        annotations = [
          make_annotation(category: "cat"),
          instance_double(
            Annotation::Record,
            category: nil,
            shape_type: nil,
            deleted_at: nil,
            label_config_issues: [],
            label_config_has_errors: false,
            label_config_checked_version_id: "v1"
          )
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["annotation.count"]).to eq("2")
        expect(result.keys.grep(/^category\./)).to be_empty
      end
    end

    context "with the stored check columns" do
      it "counts flagged annotations, per-code issues and unchecked annotations" do
        annotations = [
          make_annotation(category: "cat", issues: [], has_errors: false),
          make_annotation(category: "bird", issues: [issue(:unknown_category)], has_errors: true),
          make_annotation(category: "fish", issues: [issue(:unknown_category)], has_errors: true),
          make_annotation(category: "dog", issues: [], has_errors: false, checked: "old")
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["label_config_issue.count"]).to eq("2")
        expect(result["label_config_issue.unknown_category.count"]).to eq("2")
        expect(result["label_config_issue.unchecked.count"]).to eq("1")
        expect(result["orphan_category.count"]).to eq("2")
      end

      it "counts warnings per code without flagging the annotation" do
        annotations = [
          make_annotation(category: "cat", issues: [issue(:hidden_value)], has_errors: false)
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["label_config_issue.count"]).to eq("0")
        expect(result["label_config_issue.hidden_value.count"]).to eq("1")
        expect(result["orphan_category.count"]).to eq("0")
      end

      it "reports 0 for every code when there are no issues" do
        result = described_class.call(make_entry(annotations: [make_annotation(category: "cat")]))

        expect(result["label_config_issue.unknown_tool.count"]).to eq("0")
        expect(result["label_config_issue.unknown_category.count"]).to eq("0")
      end

      it "excludes deleted annotations from the issue counts" do
        annotations = [
          make_annotation(category: "bird", issues: [issue(:unknown_category)], has_errors: true),
          make_annotation(
            category: "bird", issues: [issue(:unknown_category)], has_errors: true, deleted: true
          )
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["label_config_issue.count"]).to eq("1")
        expect(result["orphan_category.count"]).to eq("1")
      end
    end

    context "with shape dimensions" do
      it "counts annotations by shape type, stripping the modality prefix" do
        annotations = [
          make_annotation(category: "cat", type: "idah-video:bounding-box"),
          make_annotation(category: "dog", type: "idah-video:bounding-box"),
          make_annotation(category: "cat", type: "idah-video:polygon")
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["shape.bounding-box.count"]).to eq("2")
        expect(result["shape.polygon.count"]).to eq("1")
      end

      it "keeps the type as-is when there is no modality prefix" do
        annotations = [make_annotation(category: "cat", type: "bounding-box")]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["shape.bounding-box.count"]).to eq("1")
      end

      it "emits no shape keys when annotations have no dimensions" do
        annotations = [make_annotation(category: "cat")]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result.keys.none? { |k| k.start_with?("shape.") }).to be true
      end

      it "zero-fills shape types from tool-type config keys" do
        config = { "idah-video:bounding-box" => {}, "idah-video:polygon" => {} }
        annotations = [make_annotation(category: "cat", type: "idah-video:bounding-box")]
        result = described_class.call(make_entry(annotations: annotations, config: config))

        expect(result["shape.bounding-box.count"]).to eq("1")
        expect(result["shape.polygon.count"]).to eq("0")
      end
    end

    context "with system-shape annotations (declared in the plugin manifest)" do
      before do
        allow(PluginSystem::SystemShapes).to receive(:for_all).and_return(Set["idah-image:done-area"])
      end

      it "excludes system-shape annotations from the annotation and shape counts" do
        config = { "idah-video:bounding-box" => { values: [{ id: "cat" }] } }
        annotations = [
          make_annotation(category: "cat", type: "idah-video:bounding-box"),
          make_annotation(category: "done_area", type: "idah-image:done-area")
        ]
        result = described_class.call(make_entry(annotations: annotations, config: config))

        expect(result["annotation.count"]).to eq("1")
        expect(result["shape.bounding-box.count"]).to eq("1")
        expect(result["shape.done-area.count"]).to be_nil
      end

      it "reports no counts when only system-shape annotations are present" do
        annotations = [make_annotation(category: "done_area", type: "idah-image:done-area")]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["annotation.count"]).to eq("0")
        expect(result.keys.none? { |k| k.start_with?("category.", "shape.") }).to be true
      end

      it "does not count system-shape annotations as unchecked" do
        annotations = [
          make_annotation(category: "done_area", type: "idah-image:done-area", checked: "old")
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["label_config_issue.unchecked.count"]).to eq("0")
      end
    end

    context "with soft-deleted annotations" do
      it "excludes deleted annotations from all counts" do
        annotations = [
          make_annotation(category: "cat", type: "idah-video:bounding-box"),
          make_annotation(category: "dog", type: "idah-video:polygon", deleted: true)
        ]
        result = described_class.call(make_entry(annotations: annotations))

        expect(result["annotation.count"]).to eq("1")
        expect(result.keys.grep(/^category\./)).to be_empty
        expect(result["shape.bounding-box.count"]).to eq("1")
        expect(result["shape.polygon.count"]).to be_nil
      end
    end
  end
end

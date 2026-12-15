# frozen_string_literal: true

require "spec_helper"

RSpec.describe AnnotationValidator do
  def config(tool: "t:box", values: [{ id: "a" }], properties: [])
    { tool => { values: values, properties: properties } }
  end

  def annotation(shape_type: "t:box", category: "a", properties: {})
    { shape_type: shape_type, category: category, properties: properties }
  end

  describe ".call" do
    it "reports an unknown tool when the shape type is not a config key" do
      issues = described_class.call(annotation, {})

      expect(issues).to eq([{ code: :unknown_tool, severity: :error, path: "shape_type" }])
    end

    it "reports an unknown category" do
      issues = described_class.call(annotation(category: "z"), config)

      expect(issues.map { |i| i[:code] }).to eq([:unknown_category])
    end

    it "accepts a category that is any entry in the tool's values" do
      issues = described_class.call(annotation(category: "a"), config)

      expect(issues).to be_empty
    end

    it "reports a property key with no definition" do
      issues = described_class.call(annotation(properties: { "q" => 1 }), config)

      expect(issues.map { |i| i[:code] }).to eq([:unknown_property])
    end

    it "reports a type mismatch" do
      cfg = config(properties: [{ id: "p", type: "text", format: {} }])
      issues = described_class.call(annotation(properties: { "p" => 5 }), cfg)

      expect(issues.map { |i| i[:code] }).to eq([:type_mismatch])
    end

    it "reports an unknown option for a select value" do
      cfg = config(properties: [{ id: "p", type: "single-select", format: { options: [{ id: "a" }] } }])
      issues = described_class.call(annotation(properties: { "p" => "b" }), cfg)

      expect(issues.map { |i| i[:code] }).to eq([:unknown_option])
    end

    it "reports an out-of-range value" do
      cfg = config(properties: [{ id: "p", type: "integer", format: { minimum: 5 } }])
      issues = described_class.call(annotation(properties: { "p" => 4 }), cfg)

      expect(issues.map { |i| i[:code] }).to eq([:out_of_range])
    end

    it "reports a missing required property" do
      cfg = config(properties: [{ id: "p", type: "integer", required: true, format: {} }])
      issues = described_class.call(annotation(properties: {}), cfg)

      expect(issues.map { |i| i[:code] }).to eq([:missing_required])
    end

    it "does not report a missing required property that is hidden" do
      cfg = config(
        properties: [
          { id: "p", type: "integer", required: true, format: {},
            visibility: ["eq", [["get", ["category"]], "other"]] }
        ]
      )
      issues = described_class.call(annotation(category: "a", properties: {}), cfg)

      expect(issues).to be_empty
    end

    it "reports a hidden value as a warning" do
      cfg = config(
        properties: [
          { id: "p", type: "integer", format: {},
            visibility: ["eq", [["get", ["category"]], "other"]] }
        ]
      )
      issues = described_class.call(annotation(category: "a", properties: { "p" => 1 }), cfg)

      expect(issues).to eq([{ code: :hidden_value, severity: :warning, path: "properties.p" }])
    end

    it "skips system shapes" do
      allow(PluginSystem::SystemShapes).to receive(:for_all).and_return(Set["idah-image:done-area"])

      issues = described_class.call(annotation(shape_type: "idah-image:done-area"), {})

      expect(issues).to be_empty
    end

    it "does not crash on a config that fails the schema" do
      broken = { "t:box" => { "values" => "not-an-array", "properties" => "not-an-array" } }

      expect { described_class.call(annotation, broken) }.not_to raise_error
      # It reports what it can: with no usable values, the category reads as unknown.
      expect(described_class.call(annotation, broken).map { |i| i[:code] }).to eq([:unknown_category])
    end

    it "reads a config with string keys and an annotation with symbol property keys" do
      cfg = {
        "t:box" => {
          "values" => [{ "id" => "a" }],
          "properties" => [{ "id" => "p", "type" => "integer", "format" => {} }]
        }
      }
      issues = described_class.call({ shape_type: "t:box", category: "a", properties: { p: 1 } }, cfg)

      expect(issues).to be_empty
    end
  end

  describe ".errors?" do
    it "is true when an issue is an error" do
      expect(described_class.errors?([{ code: :unknown_tool, severity: :error, path: "shape_type" }])).to be(true)
    end

    it "is false when every issue is a warning" do
      issues = [{ code: :hidden_value, severity: :warning, path: "properties.p" }]
      expect(described_class.errors?(issues)).to be(false)
    end

    it "is false for an empty list" do
      expect(described_class.errors?([])).to be(false)
    end
  end

  describe "severities" do
    it "fixes a severity per code" do
      expect(described_class::SEVERITIES[:hidden_value]).to eq(:warning)
      expect(described_class::SEVERITIES.except(:hidden_value).values.uniq).to eq([:error])
    end
  end
end

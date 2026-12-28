# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelConfigVisibility do
  describe ".visible?" do
    it "returns a boolean visibility as-is" do
      expect(described_class.visible?(true, {})).to be(true)
      expect(described_class.visible?(false, {})).to be(false)
    end

    it "treats a missing visibility (nil) as not visible" do
      expect(described_class.visible?(nil, {})).to be(false)
    end

    it "evaluates an AST node against the annotation value" do
      visibility = ["eq", [["get", ["category"]], "vehicles/car"]]

      expect(described_class.visible?(visibility, { "category" => "vehicles/car" })).to be(true)
      expect(described_class.visible?(visibility, { "category" => "vehicles/bus" })).to be(false)
    end

    it "reads a property variable" do
      visibility = ["eq", [["get", ["properties.occluded"]], true]]

      expect(described_class.visible?(visibility, { "properties" => { "occluded" => true } })).to be(true)
      expect(described_class.visible?(visibility, { "properties" => {} })).to be(false)
    end
  end

  describe ".object_variables" do
    it "flattens a nested value into dot-separated entries" do
      expect(described_class.object_variables({ "category" => "a", "properties" => { "x" => 1 } })).to eq(
        { "category" => "a", "properties.x" => 1 }
      )
    end

    it "keeps arrays whole" do
      expect(described_class.object_variables({ "properties" => { "colors" => %w[red blue] } })).to eq(
        { "properties.colors" => %w[red blue] }
      )
    end

    it "returns an empty hash for a non-hash" do
      expect(described_class.object_variables(nil)).to eq({})
    end
  end
end

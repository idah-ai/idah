# frozen_string_literal: true

require "spec_helper"

RSpec.describe LabelingConfigSchema do
  let(:valid_config) do
    {
      "idah-video:bounding-box" => {
        "order" => 0,
        "values" => [
          { "id" => "vehicles/car", "label" => "Car", "color" => "#F6402B", "text_color" => "#FFFFFF" },
          { "id" => "vehicles/bus", "label" => "Bus", "parent" => "vehicles", "children" => [] }
        ],
        "properties" => [
          { "id" => "occlusion", "type" => "boolean", "required" => true, "format" => {},
            "visibility" => ["eq", [["get", ["category"]], "vehicles/car"]] }
        ]
      },
      "entry:root" => { "values" => [], "properties" => [] }
    }
  end

  describe ".valid?" do
    it "accepts a valid config" do
      expect(described_class.valid?(valid_config)).to be(true)
    end

    it "accepts an empty config" do
      expect(described_class.valid?({})).to be(true)
    end

    it "accepts a config with string or symbol keys" do
      expect(described_class.valid?({ "t:box" => { values: [], properties: [] } })).to be(true)
    end

    it "rejects a non-hash config" do
      expect(described_class.valid?([])).to be(false)
    end

    it "rejects a shape config that is not a hash" do
      expect(described_class.valid?({ "t:box" => "nope" })).to be(false)
    end

    it "rejects a missing values array" do
      expect(described_class.valid?({ "t:box" => { "properties" => [] } })).to be(false)
    end

    it "rejects a values entry without an id" do
      config = { "t:box" => { "values" => [{ "label" => "Car" }], "properties" => [] } }
      expect(described_class.valid?(config)).to be(false)
    end

    it "rejects a property without a type" do
      expect(described_class.valid?({ "t:box" => { "values" => [], "properties" => [{ "id" => "p" }] } })).to be(false)
    end

    it "rejects a non-integer order" do
      config = { "t:box" => { "values" => [], "properties" => [], "order" => "first" } }
      expect(described_class.valid?(config)).to be(false)
    end

    it "ignores extra keys" do
      expect(described_class.valid?({ "t:box" => { "values" => [], "properties" => [], "extra" => true } })).to be(true)
    end
  end

  describe ".errors" do
    it "returns no errors for a valid config" do
      expect(described_class.errors(valid_config)).to eq([])
    end

    it "returns a message naming the offending key" do
      errors = described_class.errors({ "t:box" => { "values" => "nope", "properties" => [] } })

      expect(errors).not_to be_empty
      expect(errors.join).to include("t:box")
    end

    it "returns a message for a non-hash config" do
      expect(described_class.errors([])).to include("must be a hash")
    end
  end
end

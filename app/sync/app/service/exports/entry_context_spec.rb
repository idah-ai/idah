# frozen_string_literal: true

require_relative "../../spec_helper"

RSpec.describe Exports::EntryContext do
  let(:entry) { double("entry", id: "entry-1") }

  before do
    allow(Api[:idah].dataset.annotations).to receive(:index_all).and_return([])
  end

  describe "#annotations" do
    it "requests the entry's live annotations" do
      described_class.new(entry).annotations

      expect(Api[:idah].dataset.annotations).to have_received(:index_all)
        .with(filter: { entry_id: "entry-1", deleted: "false" }, included: ["project_members"])
    end

    it "merges the given filter" do
      described_class.new(entry).annotations(shape_type: "idah-image:bounding-box")

      expect(Api[:idah].dataset.annotations).to have_received(:index_all)
        .with(
          filter: { shape_type: "idah-image:bounding-box", entry_id: "entry-1", deleted: "false" },
          included: ["project_members"]
        )
    end

    it "skips the invalid annotations for exclude" do
      described_class.new(entry, { invalid_annotations: "exclude" }).annotations

      expect(Api[:idah].dataset.annotations).to have_received(:index_all)
        .with(
          filter: { entry_id: "entry-1", deleted: "false", label_config_status__neq: "invalid" },
          included: ["project_members"]
        )
    end

    it "keeps the invalid annotations for include" do
      described_class.new(entry, { invalid_annotations: "include" }).annotations

      expect(Api[:idah].dataset.annotations).to have_received(:index_all)
        .with(filter: { entry_id: "entry-1", deleted: "false" }, included: ["project_members"])
    end

    it "keeps the invalid annotations for exclude_entries" do
      described_class.new(entry, { invalid_annotations: "exclude_entries" }).annotations

      expect(Api[:idah].dataset.annotations).to have_received(:index_all)
        .with(filter: { entry_id: "entry-1", deleted: "false" }, included: ["project_members"])
    end
  end
end

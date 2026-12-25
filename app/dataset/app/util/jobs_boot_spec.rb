# frozen_string_literal: true

RSpec.describe JobsBoot do
  describe ".start!" do
    it "does not start the scheduler in :task mode" do
      allow(Verse).to receive(:mode).and_return(:task)

      expect(SCHEDULER).not_to receive(:start)
      expect(EXECUTOR).not_to receive(:start)

      described_class.start!
    end

    it "does not start the scheduler in :test mode" do
      allow(Verse).to receive(:mode).and_return(:test)

      expect(SCHEDULER).not_to receive(:start)
      expect(EXECUTOR).not_to receive(:start)

      described_class.start!
    end

    it "starts the scheduler in single-worker :server mode" do
      allow(Verse).to receive(:mode).and_return(:server)
      allow(ENV).to receive(:fetch).with("PUMA_WORKERS", 1).and_return("1")

      expect(SCHEDULER).to receive(:start)
      expect(EXECUTOR).to receive(:start)

      described_class.start!
    end

    it "starts the scheduler in :server mode when PUMA_WORKERS is unset" do
      allow(Verse).to receive(:mode).and_return(:server)
      allow(ENV).to receive(:fetch).with("PUMA_WORKERS", 1).and_return(1)

      expect(SCHEDULER).to receive(:start)
      expect(EXECUTOR).to receive(:start)

      described_class.start!
    end

    it "does not start the scheduler in multi-worker :server mode" do
      allow(Verse).to receive(:mode).and_return(:server)
      allow(ENV).to receive(:fetch).with("PUMA_WORKERS", 1).and_return("4")

      expect(SCHEDULER).not_to receive(:start)
      expect(EXECUTOR).not_to receive(:start)

      described_class.start!
    end
  end
end

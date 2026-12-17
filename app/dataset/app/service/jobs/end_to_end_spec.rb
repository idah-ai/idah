# frozen_string_literal: true

module Spec
  class EndToEndJob < Jobs::Base
    class << self
      attr_accessor :ran_with
    end

    def run_impl
      self.class.ran_with = arguments
    end
  end
end

RSpec.describe "Jobs end to end", database: true do
  let(:service) { Jobs::Service.new(Verse::Auth::Context[:system]) }
  let(:scheduler) { Jobs::Scheduler.new }

  before do
    Spec::EndToEndJob.ran_with = nil

    # Run the dispatched job inline so it shares the example's transaction.
    thread_pool = double("ThreadPool")
    allow(thread_pool).to receive(:run) { |&block| block.call }
    scheduler.instance_variable_set(:@thread_pool, thread_pool)
  end

  it "runs a job created through the service" do
    job = service.create("Spec::EndToEndJob", arguments: { "value" => 42 })

    # One scheduler tick: lock the available jobs and dispatch them.
    scheduler.jobs.lock_available(1).each { |record| scheduler.process(record) }

    expect(Spec::EndToEndJob.ran_with).to eq({ value: 42 })

    completed = service.show(job.id)
    expect(completed.status).to eq("completed")
    expect(completed.progress).to eq(1.0)
  end
end

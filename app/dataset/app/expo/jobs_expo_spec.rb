# frozen_string_literal: true

RSpec.describe JobsExpo, type: :exposition, as: :system do
  let(:job_id) { "019bba87-650e-74e8-a68a-bc49bfff2527" }

  it "signals the scheduler when a job is created" do
    expect(SCHEDULER).to receive(:signal)

    Verse.publish_resource_event(
      resource_type: Resource::Dataset::Jobs,
      resource_id: job_id,
      event: "created",
      payload: {}
    )
  end

  it "signals the scheduler when a job is rescheduled" do
    expect(SCHEDULER).to receive(:signal)

    Verse.publish_resource_event(
      resource_type: Resource::Dataset::Jobs,
      resource_id: job_id,
      event: "rescheduled",
      payload: {}
    )
  end

  # The listener is what makes a new job run without waiting for the scheduler's
  # 60 s poll: creating a job through the service publishes the `created` event.
  it "signals the scheduler when a job is created through the service", database: true do
    expect(SCHEDULER).to receive(:signal)

    Jobs::Service.new(Verse::Auth::Context[:system]).create("Spec::DatasetJob")
  end
end

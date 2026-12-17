# frozen_string_literal: true

# Listener-only exposition: the dataset service exposes no jobs API. It only
# wakes the scheduler when a job is created or rescheduled, so a new job runs
# without waiting for the scheduler's 60 s poll.
class JobsExpo < Verse::Exposition::Base
  expose on_resource_event(Resource::Dataset::Jobs, "created") do
    desc "When a job is created, signal the scheduler to wake up" \
      "and try to process it."
  end
  def signal_on_created
    SCHEDULER.signal
  end

  expose on_resource_event(Resource::Dataset::Jobs, "rescheduled") do
    desc "When a job is rescheduled, signal the scheduler to wake up" \
      "and try to process it."
  end
  def signal_on_rescheduled
    SCHEDULER.signal
  end
end

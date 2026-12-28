# frozen_string_literal: true

# Setup the jobs scheduler and executor for the dataset service.
SCHEDULER = Jobs::Scheduler.new
EXECUTOR = Executor.new(4)

Verse.on_stop do
  SCHEDULER.stop
  EXECUTOR.stop
end

Verse.on_boot do
  JobsBoot.start!
end

# frozen_string_literal: true

# Decides whether the jobs scheduler and executor start at boot.
#
# They must only run in `:server` mode: `Verse.on_boot` also runs in `:task` and
# `:test`, and the one-off label-config check is a rake task that must not run
# the sweeps it queues. In multi-worker mode puma's `before_worker_boot` starts
# them per worker instead, so the initializer only starts them for one worker.
# This service's `puma.rb` does not set `PUMA_WORKERS`, so an unset value means
# a single worker.
module JobsBoot
  def self.start!
    return unless Verse.mode == :server
    return if ENV.fetch("PUMA_WORKERS", 1).to_i > 1

    SCHEDULER.start
    EXECUTOR.start
  end
end

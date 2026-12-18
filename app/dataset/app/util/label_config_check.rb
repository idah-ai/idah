# frozen_string_literal: true

# One-off label-config check: for each dataset, in its own transaction (never
# one transaction for several datasets — an apply over several datasets deadlocks
# with a save, see the plan's "Apply locking"), bump the generation, set
# `syncing_stats` and queue a sweep job for the dataset's current version.
#
# Run it once when the feature ships, and again whenever the rules themselves
# change; it can also be run by hand for a single dataset. The rake task
# (`config/tasks/label_config.rake`) is a thin wrapper.
class LabelConfigCheck
  def initialize
    @system = Verse::Auth::Context[:system]
    @datasets = Dataset::Repository.new(@system)
    @jobs = Jobs::Service.new(@system)
  end

  # Queue a sweep for every dataset, or for one dataset id. Returns the number
  # of jobs queued.
  def run(dataset_id: nil)
    ids = dataset_id ? [dataset_id] : all_dataset_ids
    ids.each { |id| queue(id) }
    ids.size
  end

  private

  def all_dataset_ids
    @datasets.client { |db| db[:datasets].select_map(:id) }
  end

  def queue(dataset_id)
    @datasets.transaction do
      generation = @datasets.start_sweep!(dataset_id)
      version_id = @datasets.client do |db|
        db[:datasets].where(id: dataset_id).get(:label_config_version_id)
      end
      @jobs.create(
        "LabelConfig::SweepJob",
        arguments: { dataset_id: dataset_id, version_id: version_id, generation: generation }
      )
    end
  end
end

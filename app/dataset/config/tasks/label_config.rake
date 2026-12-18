# frozen_string_literal: true

# Run the one-off label-config check. It queues a sweep job per dataset; the
# servers' schedulers pick the jobs up (within the 60 s poll if the wake-up
# event doesn't reach them).
#
#   bundle exec rake label_config:check
#   bundle exec rake "label_config:check[<dataset_id>]"
namespace :label_config do
  desc "Queue a label-config check sweep for every dataset, or one dataset id"
  task :check, [:dataset_id] => :environment do |_t, args|
    count = LabelConfigCheck.new.run(dataset_id: args[:dataset_id])
    puts "Queued #{count} label-config sweep job(s)."
  end
end

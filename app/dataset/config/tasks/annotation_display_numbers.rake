# frozen_string_literal: true

namespace :annotation_display_numbers do
  desc "Backfill and verify display references for every entry, including deleted annotations"
  task backfill: :environment do
    context = Verse::Auth::Context[:system]
    annotations = Annotation::Repository.new(context)
    count = 0
    Entry::Repository.new(context).chunked_index({}).each do |entry|
      annotations.transaction do
        annotations.display_number_allocator(entry.id)
        records = annotations.scoped(:read).where(entry_id: entry.id)
                             .select(:id, :category, :shape_type, :metadata)
        AnnotationDisplayNumbers.verify!(entry.id, records)
      end
      count += 1
    end
    puts "Verified display references for #{count} entries."
  end
end

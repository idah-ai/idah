# frozen_string_literal: true

module EntryStats
  class Service < Verse::Service::Base
    use entry_stats: EntryStat::Repository
    use_system system_entries: Entry::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      entry_stats.index(
        filter,
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )
    end

    def show(id, included: [])
      entry_stats.find!(id, included: included)
    end

    # The full recompute, run when an entry is submitted or errored. It locks the
    # entry FOR NO KEY UPDATE before reading, so it can't overwrite the
    # label_config_issue.* keys an annotation save writes meanwhile.
    def recompute(entry_id)
      EntryStats::Recompute.call(entry_id)
    end
  end
end

# frozen_string_literal: true

module Log
  class Service < Verse::Service::Base
    use logs: Log::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      logs.index(
        filter,
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )
    end

    def show(id, included: [])
      logs.find!(id, included: included)
    end

    def create(attributes)
      logs.transaction do
        id = logs.create(attributes)
        logs.find!(id)
      end
    end

    def create_or_increment_annotation_update(attributes)
      logs.upsert_annotation_update(attributes)
    end
  end
end

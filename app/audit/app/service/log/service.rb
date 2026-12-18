# frozen_string_literal: true

module Log
  class Service < Verse::Service::Base
    use logs: Log::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      filter = filter.dup

      # A caller filtering on project ids plus `project_id__exists=false` wants
      # matching projects and project-less rows together: rewrite the pair into
      # the single `project_id IN (...) OR project_id IS NULL` filter. Applied
      # as-is, the built-in filters would AND them into an impossible condition.
      # The exists value arrives as "false" over HTTP and as boolean false from
      # Ruby, so compare via to_s.
      if filter[:project_id__exists].to_s == "false" &&
         (project_ids = filter.delete(:project_id))
        filter.delete(:project_id__exists)
        filter[:__project_id_or_null__] = project_ids
      end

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

# frozen_string_literal: true

module Jobs
  # Thin CRUD wrapper over the service's `Jobs::Repository`, shared by every
  # service that runs the job system.
  class Service < Verse::Service::Base
    use Jobs::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      repo.index(
        filter,
        included:,
        page:,
        items_per_page:,
        sort:,
        query_count:
      )
    end

    def show(id, included: [])
      repo.find!(id, included:)
    end

    def delete(id)
      repo.delete(id)
    end

    def create(
      job_class,
      arguments: {},
      priority: 0,
      scheduled_at: Time.now,
      unicity: nil
    )
      repo.transaction do
        record = {
          job_class: job_class,
          arguments: arguments,
          priority: priority,
          status: "pending",
          scheduled_at: scheduled_at,
          unicity:,
          retry_count: 0,
          progress: 0.0
        }

        record_id = repo.create(record)
        repo.find!(record_id)
      end
    end

    def update(record)
      repo.update!(record.id, record.attributes)
      repo.find!(record.id)
    end
  end
end

# frozen_string_literal: true

module Jobs
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Jobs

    field :id, type: String, primary: true
    field :job_class, type: String

    field :arguments, type: Hash

    field :priority, type: Integer
    field :status, type: String
    field :progress, type: Float

    field :retry_count, type: Integer
    field :error, type: String
    field :unicity, type: String

    field :scheduled_at, type: Time

    field :created_at, type: Time
    field :updated_at, type: Time
  end

  class Repository < Jobs::RepositoryBase
    self.table = "jobs"
    self.resource = Resource::Dataset::Jobs

    # System scope only: the dataset service exposes no jobs API, so only the
    # scheduler (system context) reads or writes jobs.
    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }
      end
    end
  end
end

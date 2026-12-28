# frozen_string_literal: true

module Jobs
  class Record < Verse::Model::Record::Base
    type Resource::Sync::Jobs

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

    has_many :exports, repository: "Exports::Repository", foreign_key: :job_id
  end

  class Repository < Jobs::RepositoryBase
    self.table = "jobs"
    self.resource = Resource::Sync::Jobs

    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }
        scope.as_org_owner? {
          org_ids = auth_context.custom_scopes[:org]

          # Org projects ∪ projects where the actor is an enabled project_owner
          # (the sync as_user rule).
          project_ids = org_and_member_project_ids(org_ids)

          frag = <<-SQL
            EXISTS (
              SELECT 1
              FROM exports
              WHERE exports.job_id = jobs.id
                AND exports.project_id IN :project_ids
            )
          SQL

          table.where(Sequel.lit(frag, project_ids:))
        }
        scope.as_user? {
          account_id = auth_context.metadata[:id]

          # Get project IDs where the user is a project owner.
          # This ensures that users can access jobs for projects they own.
          project_ids = ProjectMembership::Lookup.new.memberships_for(account_id)
                                                 .select { |m| m.role == "project_owner" }
                                                 .map(&:project_id)

          frag = <<-SQL
            EXISTS (
              SELECT 1
              FROM exports
              WHERE exports.job_id = jobs.id
                AND exports.project_id IN :project_ids
            )
          SQL

          table.where(Sequel.lit(frag, project_ids:))
        }
      end
    end

    private

    # Org projects ∪ projects where the actor is an enabled project_owner member
    # (the sync as_user rule). An org_owner who is a reviewer on a foreign
    # project therefore gets no sync access there.
    def org_and_member_project_ids(org_ids)
      account_id = auth_context.metadata[:id]
      lookup = ProjectMembership::Lookup.new

      project_ids = lookup.project_ids_for_organizations(org_ids)
      project_ids += lookup.memberships_for(account_id)
                           .select { |m| m.role == "project_owner" }
                           .map(&:project_id)

      project_ids.uniq
    end
  end
end

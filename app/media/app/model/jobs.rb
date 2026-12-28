# frozen_string_literal: true

module Jobs
  class Record < Verse::Model::Record::Base
    type Resource::Media::Jobs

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
    self.resource = Resource::Media::Jobs

    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }

        scope.as_org_owner? { scope_with_org_and_member_projects_medias }

        scope.as_user? { scope_with_member_projects_medias }
      end
    end

    private

    def scope_with_org_projects_medias
      org_ids = auth_context.custom_scopes[:org]
      project_ids = ProjectMembership::Lookup.new.project_ids_for_organizations(org_ids)

      frag = <<-SQL
        EXISTS (
          SELECT 1
          FROM medias
          WHERE medias.resource = (arguments->>'resource')
            AND medias.project_id IN :project_ids
        )
      SQL

      table.where(Sequel.lit(frag, project_ids:))
    end

    # as_org_owner union: org projects ∪ projects where the actor is an enabled
    # member.
    def scope_with_org_and_member_projects_medias
      account_id = auth_context.metadata[:id]
      lookup = ProjectMembership::Lookup.new

      project_ids = lookup.project_ids_for_organizations(auth_context.custom_scopes[:org])
      project_ids += lookup.memberships_for(account_id).map(&:project_id)

      frag = <<-SQL
        EXISTS (
          SELECT 1
          FROM medias
          WHERE medias.resource = (arguments->>'resource')
            AND medias.project_id IN :project_ids
        )
      SQL

      table.where(Sequel.lit(frag, project_ids: project_ids.uniq))
    end

    def scope_with_member_projects_medias
      account_id = auth_context.metadata[:id]
      project_ids = ProjectMembership::Lookup.new.memberships_for(account_id).map(&:project_id)

      frag = <<-SQL
        EXISTS (
          SELECT 1
          FROM medias
          WHERE medias.resource = (arguments->>'resource')
            AND medias.project_id IN :project_ids
        )
      SQL

      table.where(Sequel.lit(frag, project_ids:))
    end
  end
end

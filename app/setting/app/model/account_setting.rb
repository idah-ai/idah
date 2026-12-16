# frozen_string_literal: true

module AccountSetting
  class Record < Verse::Model::Record::Base
    type Resource::Setting::AccountSettings
    field :id, type: Integer, primary: true

    field :account_id, type: Integer
    field :entry_id, type: [String, NilClass], readonly: true
    field :key, type: String, readonly: true
    field :plugin, type: String, readonly: true
    field :value,
          type: [
            Hash, Array, String,
            Integer, Float, TrueClass, NilClass
          ]
  end

  class Repository < Verse::Sequel::Repository
    self.table = "account_settings"

    encoder :value, Verse::Sequel::JsonEncoder

    def scoped(action)
      auth_context.can!(action, self.class.resource) do |scope|
        scope.all? { table }

        scope.own? {
          table if action == :create

          table.where(account_id: auth_context.metadata[:id])
        }
      end
    end

    query
    def get(key, account_id:, plugin: "", entry_id: nil, default: nil)
      find_by(
        {
          key:,
          account_id:,
          plugin:,
          entry_id:
        }
      )&.value || default
    end

    event(name: "updated")
    def set(key, value, account_id:, plugin: "", entry_id: nil)
      table = scoped(:update)
      target = %i[account_id key plugin]
      target << :entry_id if entry_id
      value = Sequel.lit("?::jsonb", value.to_json)

      table.insert_conflict(
        target:,
        conflict_where: entry_id ? Sequel.lit("entry_id IS NOT NULL") : Sequel.lit("entry_id IS NULL"),
        update: { value: }
      ).insert({
                 key:,
                 value:,
                 account_id:,
                 plugin:,
                 entry_id:
               })

      true
    end

    def delete_for_entry(entry_id)
      return if entry_id.nil?

      with_db_mode(:rw) { scoped(:delete).where(entry_id:).delete }
    end

    def delete_for_account(account_id)
      with_db_mode(:rw) { scoped(:delete).where(account_id:).delete }
    end
  end
end

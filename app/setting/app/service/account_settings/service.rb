# frozen_string_literal: true

module AccountSettings
  class Service < Verse::Service::Base
    use account_settings: AccountSetting::Repository

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      account_settings.index(
        { entry_id: nil }.merge(filter),
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )
    end

    def show(id, included: [])
      account_settings.find!(id, included: included)
    end

    def create(account_id)
      Defaults::DEFAULT_ACCOUNT_SETTINGS.each do |key, value|
        account_settings.transaction do
          attributes = {
            account_id:,
            key: key,
            value: value,
          }
          account_settings.create(attributes)
        end
      end
      account_settings.index({ account_id: })
    end

    def upsert(key, value, plugin: "", entry_id: nil)
      account_id = auth_context.metadata[:id]
      account_settings.set(key, value, account_id:, plugin:, entry_id:)
      account_settings.index({ account_id:, key:, plugin:, entry_id: }).first
    end

    def delete(account_id)
      account_settings.delete_for_account(account_id)
    end

    def delete_for_entry(entry_id)
      account_settings.delete_for_entry(entry_id)
    end
  end
end

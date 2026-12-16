# frozen_string_literal: true

class AccountSettingsExpo < BaseExpo
  http_path "/account_settings"

  use_service AccountSettings::Service

  desc <<~MD
    Manage account settings for user preferences and configurations,
    including retrieval and updating of settings.
  MD

  json_api AccountSetting::Record do
    show
    index do
      allowed_filters :account_id,
                      :key,
                      :entry_id
    end
  end

  # account_id is derived from the auth context, never the request body.
  expose on_http(:post, "/upsert") do
    desc "Create or update the current account's setting by key, plugin, and optional entry ID."
    input do
      field :data, Hash do
        field(:type, String).rule("type invalid") { |x| x == Resource::Setting::AccountSettings }
        field :attributes, Hash do
          field(:key, String)
          field?(:plugin, String)
          field?(:entry_id, String).rule("invalid entry ID") do |value|
            value.match?(/\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z/i)
          end
          field(:value, [Hash, Array, String, Integer, Float, TrueClass, FalseClass, NilClass])
        end
      end
    end
    output Verse::JsonApi::Util.jsonapi_record(AccountSetting::Record)
  end
  def upsert
    attributes = params.dig(:data, :attributes)
    scope = { plugin: attributes[:plugin] || "" }
    scope[:entry_id] = attributes[:entry_id] if attributes.key?(:entry_id)
    service.upsert(
      attributes[:key],
      attributes[:value],
      **scope
    )
  end

  expose on_resource_event("iam:accounts", "created")
  def create_account_settings
    service.create(params[:resource_id])
  end

  expose on_resource_event("iam:accounts", "deleted")
  def delete_account_settings
    service.delete(params[:resource_id])
  end

  expose on_resource_event(Resource::Dataset::Entries, "deleted")
  def delete_entry_settings
    service.delete_for_entry(params[:resource_id])
  end
end

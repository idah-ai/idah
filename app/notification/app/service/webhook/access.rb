# frozen_string_literal: true

module Webhook
  # Keeps the webhooks whose owner may receive an event. Owner status comes from
  # IAM; `org` rules are local, other rules are checked by the owning service.
  # A failed service check allows nobody.
  class Access < Verse::Service::Base
    use_system_repo webhooks: Webhook::Repository

    # Maps eligible webhooks to their authorized organization IDs, when applicable.
    def recipients(subscribed, rule, retry_on_failure: false)
      owners = current_owners(subscribed)
      subscribed = subscribed.select { |webhook| active_owner?(webhook, owners) }
      return {} if subscribed.empty?

      case rule[:rule]
      when "role"
        subscribed.to_h { |webhook| [webhook, nil] }
      when "org"
        org_recipients(subscribed, owners, rule.fetch(:organization_ids).map(&:to_s))
      when "allowed"
        principals = subscribed.map { owners.fetch(_1.account_id.to_s) }.uniq
        allowed_ids = check_with_service(principals, rule, retry_on_failure:)
        subscribed.select { allowed_ids.include?(_1.account_id) }.to_h { |webhook| [webhook, nil] }
      else
        {}
      end
    end

    private

    def current_owners(subscribed)
      ids = subscribed.map(&:account_id).uniq
      return {} if ids.empty?

      Api[:idah].iam.accounts.index(filter: { id__in: ids }, page: { size: ids.size }).data.to_h do |account|
        [account.id.to_s, account]
      end
    end

    def active_owner?(webhook, owners)
      owner = owners[webhook.account_id.to_s]
      return true if owner&.enabled && owner.role_name == webhook.role_name

      webhooks.update!(webhook.id, { enabled: false })
      false
    end

    def org_recipients(subscribed, owners, organization_ids)
      subscribed.each_with_object({}) do |webhook, recipients|
        owner = owners.fetch(webhook.account_id.to_s)
        ids = owner.role_name == "admin" ? organization_ids : organization_ids & org_scope(owner)
        recipients[webhook] = ids unless ids.empty? && owner.role_name != "admin"
      end
    end

    def check_with_service(owners, rule, retry_on_failure:)
      principals = owners.map do |owner|
        { account_id: owner.id.to_i, role_name: owner.role_name, role_scope: owner.role_scope || {} }
      end

      allowed_ids = Api[:idah].public_send(rule[:service]).access.check(**rule.except(:service).compact, principals:)
      raise "invalid authorization response" unless allowed_ids.is_a?(Array)

      allowed_ids
    rescue StandardError => e
      Verse.logger&.error { "[WEBHOOK] #{rule[:service]} access check failed: #{e.class}: #{e.message}" }
      raise "webhook authorization service unavailable" if retry_on_failure

      []
    end

    def org_scope(owner)
      Array((owner.role_scope || {})[:org] || (owner.role_scope || {})["org"]).map(&:to_s)
    end
  end
end

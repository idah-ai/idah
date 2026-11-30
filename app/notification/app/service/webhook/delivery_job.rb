# frozen_string_literal: true

module Webhook
  # Sends one queued delivery. A non-2xx answer or a network error fails the
  # attempt, and the scheduler retries it with backoff.
  class DeliveryJob < Jobs::Base
    self.max_retries = 8

    def run_impl
      authorization = arguments[:authorization]
      return skip("missing authorization metadata") unless authorization.is_a?(Hash)

      webhook = webhooks.find(arguments[:webhook_id])
      return unless webhook

      return skip("webhook disabled") unless webhook.enabled

      begin
        access = Access.new(Verse::Auth::Context[:system])
        recipients = access.recipients([webhook], authorization, retry_on_failure: true)
        return skip("webhook owner is no longer authorized") unless recipients.key?(webhook)

        body = arguments.fetch(:body)
        payload = body.fetch(:payload)
        if payload.key?(:organization_ids)
          organization_ids = payload.fetch(:organization_ids) & recipients.fetch(webhook)
          return skip("webhook owner is no longer authorized") if organization_ids.empty?

          body = body.merge(payload: payload.merge(organization_ids:))
        end

        http_code, response = Delivery.post(webhook, body)
      rescue StandardError
        update_job(http_code: nil, response: nil)
        raise
      end

      update_job(http_code:, response:)
      error("HTTP #{http_code}") unless Delivery.success?(http_code)
    end

    private

    def skip(reason)
      update_job(http_code: nil, response: nil)
      emit(:error, error: "not sent: #{reason}", retryable: false)
    end

    def update_job(attributes) = jobs.no_event { _1.update!(job_id, attributes) }

    def webhooks = Webhook::Repository.new(Verse::Auth::Context[:system])

    def jobs = Jobs::Repository.new(Verse::Auth::Context[:system])
  end
end

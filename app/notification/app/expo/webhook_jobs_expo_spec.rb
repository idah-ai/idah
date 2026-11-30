# frozen_string_literal: true

require "spec_helper"

RSpec.describe WebhookJobsExpo, type: :exposition, database: true do
  let(:webhooks) { Webhook::Repository.new(Verse::Auth::Context[:system]) }
  let(:jobs) { Jobs::Repository.new(Verse::Auth::Context[:system]) }

  def create_webhook(account_id:)
    webhooks.create(
      {
        account_id:,
        role_name: "user",
        name: "Hook",
        url: "https://93.184.216.34/hook",
        secret: "whsec_#{"a" * 64}",
        events: ["dataset.project.updated"]
      }
    )
  end

  def create_job(webhook_id, authorization: { rule: "org", organization_ids: ["7"] })
    arguments = {
      webhook_id:,
      body: { event: "iam.organization.owner.added", payload: { organization_ids: %w[7 8] } }
    }
    arguments[:authorization] = authorization if authorization

    jobs.create(
      {
        job_class: "Webhook::DeliveryJob",
        arguments:,
        webhook_id:,
        status: "errored",
        retry_count: 8,
        error: "HTTP 500",
        http_code: 500,
        response: "boom",
        scheduled_at: Time.now
      }
    )
  end

  def response_records
    deserialize(JSON.parse(last_response.body, symbolize_names: true)).data
  end

  it "lists the deliveries of the caller's webhook" do
    webhook_id = create_webhook(account_id: 3)
    job_id = create_job(webhook_id)
    create_job(create_webhook(account_id: 3))

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs" }

    expect(last_response.status).to eq 200
    records = response_records
    expect(records.map(&:id)).to eq [job_id]
    expect(records.first.status).to eq "errored"
    expect(records.first.http_code).to eq 500
    expect(records.first.response).to eq "boom"
    expect(records.first.error).to eq "HTTP 500"
    expect(records.first.retry_count).to eq 8
  end

  it "shows one delivery" do
    webhook_id = create_webhook(account_id: 3)
    job_id = create_job(webhook_id)

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs/#{job_id}" }

    expect(last_response.status).to eq 200
  end

  it "omits stored arguments from list and detail for both current and legacy deliveries" do
    webhook_id = create_webhook(account_id: 3)
    current_id = create_job(webhook_id)
    legacy_id = create_job(webhook_id, authorization: nil)
    expect(jobs.find!(current_id).arguments).to have_key(:body)
    expect(jobs.find!(legacy_id).arguments).to have_key(:body)

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs" }

    expect(last_response.status).to eq 200
    records = JSON.parse(last_response.body, symbolize_names: true).fetch(:data)
    expect(records.map { _1.fetch(:id) }).to contain_exactly(current_id, legacy_id)
    records.each { |record| expect(record.fetch(:attributes)).not_to have_key(:arguments) }

    [current_id, legacy_id].each do |id|
      as_user(:user) { get "/webhooks/#{webhook_id}/jobs/#{id}" }

      expect(last_response.status).to eq 200
      attributes = JSON.parse(last_response.body, symbolize_names: true).dig(:data, :attributes)
      expect(attributes).to include(status: "errored", retry_count: 8, http_code: 500, response: "boom")
      expect(attributes).not_to have_key(:arguments)
    end
  end

  it "returns 404 for a delivery under a different webhook owned by the caller" do
    webhook_id = create_webhook(account_id: 3)
    other_webhook_id = create_webhook(account_id: 3)
    job_id = create_job(webhook_id)

    as_user(:user) { get "/webhooks/#{other_webhook_id}/jobs/#{job_id}" }

    expect(last_response.status).to eq 404
  end

  it "returns 404 for a nonexistent delivery" do
    webhook_id = create_webhook(account_id: 3)

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs/#{UUIDv7.generate}" }

    expect(last_response.status).to eq 404
  end

  it "hides deliveries of other accounts' webhooks" do
    webhook_id = create_webhook(account_id: 4)
    job_id = create_job(webhook_id)

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs" }
    expect(response_records).to be_empty

    as_user(:user) { get "/webhooks/#{webhook_id}/jobs/#{job_id}" }
    expect(last_response.status).to eq 404
  end
end

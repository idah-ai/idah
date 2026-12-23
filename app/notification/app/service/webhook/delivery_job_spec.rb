# frozen_string_literal: true

require "spec_helper"

RSpec.describe Webhook::DeliveryJob, database: true do
  let(:webhooks) { Webhook::Repository.new(Verse::Auth::Context[:system]) }
  let(:jobs) { Jobs::Repository.new(Verse::Auth::Context[:system]) }
  let(:secret) { "whsec_#{"a" * 64}" }
  let(:url) { "https://93.184.216.34/hook" }
  let(:body) do
    { nonce: "42", event: "dataset.project.updated", resource_id: "7", payload: { project: { name: "P" } } }
  end

  let(:role_name) { "user" }
  let(:owner) { { enabled: true, role_name:, role_scope: {} } }
  let(:allowed_accounts) { [3] }
  let(:authorization) do
    { rule: "allowed", service: "dataset", action: "read", resource: "dataset:projects", id: "7" }
  end

  before do
    Api[:idah].base_url = "http://idah.test"
    stub_request(:post, "http://idah.test/iam/auth/login").to_return(
      body: JSON.generate(data: {}, meta: { token: "test.eyJleHAiOjQxMDI0NDQ4MDB9.test" })
    )
    stub_request(:get, %r{\Ahttp://idah\.test/iam/accounts\?}).to_return do
      { body: JSON.generate(data: [{ type: "iam:accounts", id: "3", attributes: owner }]) }
    end
    stub_request(:post, "http://idah.test/dataset/access/_rpc").to_return do
      { body: JSON.generate(jsonrpc: "2.0", result: { allowed: allowed_accounts }, id: 1) }
    end
  end

  let(:webhook_id) do
    webhooks.create(
      {
        account_id: 3, role_name:, name: "Hook", url:, secret:,
        events: ["dataset.project.updated"], enabled: true
      }
    )
  end

  let(:job_id) do
    jobs.create(
      {
        job_class: "Webhook::DeliveryJob",
        arguments: { webhook_id:, body:, authorization: },
        webhook_id:,
        status: "running",
        scheduled_at: Time.now
      }
    )
  end

  # Runs the job like the scheduler does and returns the commands it emitted.
  def run_job
    commands = []
    described_class.new(job_id, jobs.find!(job_id)[:arguments]).run { |command, **opts| commands << [command, opts] }
    commands
  end

  it "posts the signed body and records the response" do
    stub_request(:post, url).to_return(status: 200, body: "ok")

    expect(run_job).to be_empty

    expect(
      a_request(:post, url).with { |request|
        timestamp = request.headers["X-Timestamp"]
        expected = OpenSSL::HMAC.hexdigest("sha256", secret, "#{timestamp}.#{request.body}")

        request.headers["Content-Type"] == "application/json" &&
          request.headers["X-Signature"] == "sha256=#{expected}" &&
          (Time.now.to_i - timestamp.to_i).abs < 5 &&
          JSON.parse(request.body, symbolize_names: true) == body
      }
    ).to have_been_made.once

    job = jobs.find!(job_id)
    expect(job.http_code).to eq 200
    expect(job.response).to eq "ok"
  end

  it "reports non-2xx responses as errors so the job is retried" do
    stub_request(:post, url).to_return(status: 500, body: "boom")

    expect(run_job).to eq [[:error, { error: "HTTP 500" }]]
    expect(jobs.find!(job_id).http_code).to eq 500
    expect(jobs.find!(job_id).response).to eq "boom"
  end

  it "reports connection failures as errors" do
    stub_request(:post, url).to_timeout

    expect(run_job.dig(0, 0)).to eq :error
    expect(jobs.find!(job_id).http_code).to be_nil
  end

  it "truncates long responses to 4 KB" do
    stub_request(:post, url).to_return(status: 200, body: "x" * 10_000)

    run_job

    expect(jobs.find!(job_id).response.bytesize).to eq 4096
  end

  it "gives up on a receiver that takes too long overall" do
    stub_const("Webhook::Delivery::TOTAL_TIMEOUT", 0.1)
    stub_request(:post, url).to_return do
      sleep 0.5
      { status: 200 }
    end

    expect(run_job.dig(0, 0)).to eq :error
    expect(jobs.find!(job_id).http_code).to be_nil
  end

  it "ends without sending or retrying when the webhook is disabled before the first attempt" do
    job_id
    webhooks.update!(webhook_id, { enabled: false })

    expect(execute_job).to have_attributes(
      status: "errored", retry_count: 0, http_code: nil, response: nil, error: "not sent: webhook disabled"
    )
    expect(a_request(:post, url)).not_to have_been_made
  end

  it "clears the previous HTTP result and ends when the webhook is disabled before retrying" do
    receiver = stub_request(:post, url).to_return(status: 500, body: "boom")
    expect(execute_job).to have_attributes(status: "pending", retry_count: 1, http_code: 500, response: "boom")

    webhooks.update!(webhook_id, { enabled: false })

    expect(execute_job).to have_attributes(
      status: "errored", retry_count: 1, http_code: nil, response: nil, error: "not sent: webhook disabled"
    )
    expect(receiver).to have_been_requested.once
  end

  it "doesn't send when the webhook was deleted" do
    job_id
    webhooks.delete!(webhook_id)

    expect { described_class.new(job_id, { webhook_id:, body:, authorization: }).run { |*| nil } }.not_to raise_error
    expect(a_request(:post, url)).not_to have_been_made
  end

  def execute_job
    Jobs::Scheduler.new.execute(jobs.find!(job_id))
    jobs.find!(job_id)
  end

  it "ends legacy deliveries without an HTTP request or retry" do
    jobs.update!(job_id, { arguments: { webhook_id:, body: } })

    expect(execute_job).to have_attributes(
      status: "errored", retry_count: 0, http_code: nil, error: /missing authorization metadata/
    )
    expect(a_request(:post, url)).not_to have_been_made
    expect(a_request(:get, %r{/iam/accounts})).not_to have_been_made
  end

  it "ends the job when the owner lost resource access before sending" do
    job_id
    allowed_accounts.clear

    expect(execute_job).to have_attributes(status: "errored", retry_count: 0, http_code: nil)
    expect(a_request(:post, url)).not_to have_been_made
  end

  it "checks resource access again before retrying" do
    receiver = stub_request(:post, url).to_return(status: 500)
    expect(execute_job).to have_attributes(status: "pending", retry_count: 1)

    allowed_accounts.clear

    expect(execute_job).to have_attributes(status: "errored", retry_count: 1, http_code: nil)
    expect(receiver).to have_been_requested.once
  end

  it "ends the job when the owner's account is disabled" do
    owner[:enabled] = false

    expect(execute_job).to have_attributes(status: "errored", retry_count: 0)
    expect(a_request(:post, url)).not_to have_been_made
  end

  it "ends the job when the owner account no longer exists" do
    stub_request(:get, %r{\Ahttp://idah\.test/iam/accounts\?}).to_return(body: JSON.generate(data: []))

    expect(execute_job).to have_attributes(status: "errored", retry_count: 0)
    expect(a_request(:post, url)).not_to have_been_made
  end

  it "ends the job when the owner's role changed" do
    owner[:role_name] = "org_owner"

    expect(execute_job).to have_attributes(status: "errored", retry_count: 0)
    expect(a_request(:post, url)).not_to have_been_made
  end

  it "retries without contacting the receiver when authorization is unavailable" do
    stub_request(:post, "http://idah.test/dataset/access/_rpc").to_return(status: 500)

    expect(execute_job).to have_attributes(status: "pending", retry_count: 1, http_code: nil)
    expect(a_request(:post, url)).not_to have_been_made
  end

  context "when an organization owner's scope changes" do
    let(:role_name) { "org_owner" }
    let(:authorization) { { rule: "org", organization_ids: %w[1 2] } }
    let(:body) do
      { nonce: "42", event: "iam.organization.owner.removed", resource_id: "7",
        payload: { account: { id: "7" }, organization_ids: %w[1 2] } }
    end

    it "ends the job when none of the queued organizations remain authorized" do
      owner[:role_scope] = { org: ["3"] }

      expect(execute_job).to have_attributes(status: "errored", retry_count: 0)
      expect(a_request(:post, url)).not_to have_been_made
    end

    it "signs only the still-authorized IDs and keeps the stored body and nonce across retries" do
      owner[:role_scope] = { org: %w[1 2] }
      sent = []
      stub_request(:post, url).to_return do |request|
        expected = OpenSSL::HMAC.hexdigest("sha256", secret, "#{request.headers["X-Timestamp"]}.#{request.body}")
        expect(request.headers["X-Signature"]).to eq("sha256=#{expected}")
        sent << JSON.parse(request.body, symbolize_names: true)
        { status: sent.size == 1 ? 500 : 200 }
      end

      expect(execute_job).to have_attributes(status: "pending", retry_count: 1)
      owner[:role_scope] = { org: %w[2 3] }
      expect(execute_job).to have_attributes(status: "completed", retry_count: 1)
      expect(sent.map { _1.dig(:payload, :organization_ids) }).to eq([%w[1 2], ["2"]])
      expect(sent.map { _1[:nonce] }).to eq(%w[42 42])
      expect(jobs.find!(job_id)[:arguments][:body]).to eq(body)
    end
  end

  it "re-checks the URL at send time" do
    allow(Resolv).to receive(:getaddresses).and_return(["10.0.0.5"])

    expect(run_job.dig(0, 0)).to eq :error
    expect(a_request(:post, url)).not_to have_been_made
  end
end

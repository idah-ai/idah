# frozen_string_literal: true

require "dotenv"

Dotenv.load(".env", ".env.test")

require "rspec"
require "webmock/rspec"
require "simplecov"

require "bundler"
Bundler.require(:default, "test")

require "zeitwerk"

loader = Zeitwerk::Loader.new
loader.inflector.inflect("uuid_v7" => "UUIDv7")
loader.setup

SimpleCov.start do
  add_filter "/spec/"
  add_group "API", "lib/api"
end

COMMON_PATH = File.expand_path("..", __dir__)

WebMock.disable_net_connect!(allow_localhost: true)

RSpec.configure do |config|
  config.expect_with :rspec do |expectations|
    expectations.include_chain_clauses_in_custom_matcher_descriptions = true
  end

  config.mock_with :rspec do |mocks|
    mocks.verify_partial_doubles = true
  end

  # This option will default to `:apply_to_host_groups` in RSpec 4
  config.shared_context_metadata_behavior = :apply_to_host_groups

  # Run specs in random order to surface order dependencies
  config.order = :random

  # Seed global randomization in this process using the `--seed` CLI option
  Kernel.srand config.seed

  config.after(:each) do
    WebMock.reset!
  end
end

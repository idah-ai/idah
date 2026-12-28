# frozen_string_literal: true

module LabelConfigVersion
  # Versions are immutable, so the schema result for a version id never changes
  # within a release. The cache keeps the parsed config and its schema errors
  # per version id, so a config that fails the schema (a backfilled one) is
  # reported the same way everywhere without re-validating on every read.
  #
  # The cache is process-local and never invalidated: a version id always maps
  # to the same config. `reset!` exists for specs.
  module SchemaCache
    @mutex = Mutex.new
    @entries = {}

    class << self
      # The schema errors for a version's config, computed once per version id.
      # A nil version id (no version yet) is validated without caching.
      def errors(version_id, config)
        return LabelingConfigSchema.errors(config) if version_id.nil?

        @mutex.synchronize do
          @entries[version_id] ||= {
            config: config,
            errors: LabelingConfigSchema.errors(config)
          }
        end[:errors]
      end

      # The parsed config cached for a version id, or nil when not cached yet.
      def config(version_id)
        @mutex.synchronize { @entries[version_id]&.[](:config) }
      end

      # Cache a version's config (loading it once) along with its schema errors.
      # A no-op when the version is already cached, so a concurrent loader's
      # entry wins.
      def store(version_id, config)
        return if version_id.nil?

        @mutex.synchronize do
          @entries[version_id] ||= {
            config: config,
            errors: LabelingConfigSchema.errors(config)
          }
        end
      end

      def reset!
        @mutex.synchronize { @entries = {} }
      end
    end
  end
end

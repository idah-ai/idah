# frozen_string_literal: true

module Exports
  class EntryContext
    attr_reader :record

    def initialize(entry, options = {})
      @record = entry
      @options = options
    end

    def annotations(filter = {})
      filter = filter.merge(entry_id: @record.id, deleted: "false")
      # `exclude` skips the invalid annotations only; warnings and unchecked
      # annotations are kept.
      filter[:label_config_status__neq] = "invalid" if exclude?

      Api[:idah].dataset.annotations.index_all(
        filter:,
        included: ["project_members"]
      ).map do |annotation|
        AnnotationContext.new(annotation)
      end
    end

    def medias(filter = {})
      Api[:idah].media.medias.index_all(
        filter: filter.merge(resource: @record.resource)
      ).map do |media|
        MediaContext.new(media)
      end
    end

    private

    def exclude?
      @options[:invalid_annotations] == "exclude"
    end
  end
end

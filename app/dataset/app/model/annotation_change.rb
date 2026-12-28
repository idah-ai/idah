# frozen_string_literal: true

module AnnotationChange
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::AnnotationChanges

    field :id, type: String, primary: true
    field :annotation_id, type: String, readonly: true
    field :entry_id, type: String, readonly: true
    field :project_id, type: String, readonly: true
    field :account_id, type: Integer, readonly: true
    field :account_email, type: String, readonly: true
    field :op, type: String, readonly: true
    field :version, type: Integer, readonly: true
    field :changes, type: Array, readonly: true
    field :changed_at, type: Time, readonly: true

    # The label-config versions referenced by this row's `changes`, resolved to
    # their number, owner ("template" or "dataset") and, for a template version,
    # the template's name. Set by the repository, which resolves a whole page in
    # one query in the system context (an annotator can read the history but not
    # every template version). A version that no longer exists is left out, and
    # the config is never carried. `@fields` is frozen, so the setter swaps in a
    # merged copy.
    field :label_config_versions, type: Hash, readonly: true do
      @fields[:label_config_versions] || {}
    end

    def label_config_versions=(value)
      @fields = @fields.merge(label_config_versions: value)
    end
  end

  class Repository < Verse::Sequel::Repository
    self.table = "annotation_changes"
    self.resource = Resource::Dataset::AnnotationChanges

    encoder :changes, Verse::Sequel::JsonEncoder

    # History visibility follows annotation visibility exactly: whatever rule
    # `Annotation::Repository#scoped(:read)` applies also applies to history.
    # Do not copy the annotation scoping conditions into this repository.
    #
    # `Annotation::Repository#scoped` is public on this repository (it redefines
    # the protected base method without a visibility modifier), so calling it
    # from here also marks the auth context as checked, which
    # CheckAuthenticationHandler requires on every exposed call.
    def scoped(action)
      unless action == :read
        raise Verse::Error::Unauthorized,
              "Permission denied for \"#{action}\" action on #{self.class.resource}"
      end

      annotations = Annotation::Repository.new(auth_context)
      table.where(annotation_id: annotations.scoped(:read).select(:id))
    end

    # Every read carries the resolved label-config versions of the page's
    # `changes` (see `AnnotationChange::Record#label_config_versions`). The
    # lookup runs once per page, in the system context.
    def index(filters, **opts)
      records = super
      attach_version_labels(records)
      records
    end

    def find_by(filter, **opts)
      record = super
      attach_version_labels([record]) if record
      record
    end

    private

    # Resolve the version ids referenced by each record's `changes` in one query
    # and set the field on each record.
    def attach_version_labels(records)
      records = records.to_a.compact
      return if records.empty?

      ids = records.flat_map { |record| version_ids_in(record.changes) }.uniq
      return if ids.empty?

      labels = version_labels(ids)
      records.each do |record|
        record.label_config_versions = version_ids_in(record.changes).to_h { |id| [id, labels[id]] }.compact
      end
    end

    # The version ids in a `changes` array's `label_config_version_id` entries
    # (`["~", "label_config_version_id", old, new]`). Handles the JSONB wrappers
    # the encoder leaves in place.
    def version_ids_in(changes)
      return [] unless changes.respond_to?(:each)

      changes.flat_map do |change|
        next [] unless change.respond_to?(:[])
        next [] unless change[0].to_s == "~" && change[1].to_s == "label_config_version_id"

        [change[2], change[3]]
      end.filter_map { |value| value.to_s if value && !value.to_s.empty? }
    end

    # One query resolving version ids to their number, owner and template name,
    # in the system context. A version that no longer exists is absent.
    def version_labels(ids)
      client do |db|
        db[:label_config_versions]
          .left_join(:label_config_templates, id: Sequel[:label_config_versions][:template_id])
          .where(Sequel[:label_config_versions][:id] => ids)
          .select(
            Sequel[:label_config_versions][:id].as(:id),
            Sequel[:label_config_versions][:version].as(:version),
            Sequel[:label_config_versions][:template_id].as(:template_id),
            Sequel[:label_config_templates][:name].as(:template_name)
          )
          .all
          .to_h do |row|
            [row[:id].to_s, {
              "version" => row[:version],
              "owner" => row[:template_id] ? "template" : "dataset",
              "template_name" => row[:template_name]
            }]
          end
      end
    end
  end
end

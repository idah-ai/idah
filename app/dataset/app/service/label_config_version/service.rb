# frozen_string_literal: true

# The writer for label configuration versions and the versions API.
#
# A version belongs to exactly one owner: a shared template or one dataset.
# Versions are immutable; a save creates the owner's next number under a lock on
# the owner row. Every new version must pass the config schema, copies included;
# only backfilled configs can fail it, and they can't spread (see `validate_config!`).
#
# Every operation that moves a dataset goes through `move_dataset`, which moves
# the pointer and bumps `label_config_generation` in the caller's transaction.
module LabelConfigVersion
  class Service < Verse::Service::Base
    use versions: LabelConfigVersion::Repository,
        datasets: Dataset::Repository,
        templates: LabelConfigTemplate::Repository,
        projects: Project::Repository
    use_system jobs: Jobs::Service

    # ── API ──────────────────────────────────────────────────────────────────

    def index(filter = {}, included: [], page: 1, items_per_page: 1000, sort: nil, query_count: false)
      versions.index(
        filter,
        included: included,
        page: page,
        items_per_page: items_per_page,
        sort: sort,
        query_count: query_count
      )
    end

    def show(id, included: [])
      versions.find!(id, included: included)
    end

    # POST /label_config_versions: a template save (`template_id`) or a dataset
    # save (`dataset_id`). Both require `base_version_id`.
    def create(record)
      attributes = record.attributes
      template_id = attributes[:template_id]
      dataset_id = attributes[:dataset_id]
      base_version_id = attributes[:base_version_id]
      config = attributes[:labeling_configuration]

      if template_id.nil? == dataset_id.nil?
        raise Verse::Error::ValidationFailed, "exactly one of template_id or dataset_id is required"
      end

      raise Verse::Error::ValidationFailed, "base_version_id is required" if base_version_id.nil?

      if template_id
        save_template_version(template_id, base_version_id, config)
      else
        save_dataset_version(dataset_id, base_version_id, config)
      end
    end

    # POST /label_config_versions/:id/apply. Only a template's latest version,
    # not archived, passing the schema, can be applied; every target dataset
    # must be updatable and have the same modality. All targets are locked in id
    # order before any write, and a target whose current version differs from its
    # `expected_version_id` rejects the whole apply.
    def apply(version_id, targets)
      targets = normalize_targets(targets)
      version = versions.find!(version_id)

      if version.template_id.nil?
        raise Verse::Error::ValidationFailed, "only a template version can be applied"
      end

      datasets.transaction do
        # Lock the template FOR SHARE before the datasets, so a template save or
        # archive can't land between the checks and the moves.
        template = templates.lock_for_share!(version.template_id)

        locked = lock_targets!(targets)

        raise Verse::Error::ValidationFailed, "template is archived" if template.archived?
        unless version.version == template.latest_version
          raise Verse::Error::ValidationFailed, "only the latest version can be applied"
        end

        validate_config!(version.labeling_configuration)

        # Every target is checked before any is moved, so a rejected apply moves
        # nothing.
        validate_targets!(locked, targets, template)

        locked.each { |dataset| move_dataset(dataset.id, version.id, via: "apply") }

        version
      end
    end

    # ── Internal writers ─────────────────────────────────────────────────────

    # Insert a dataset's version 1. The dataset row is inserted first: the
    # version -> dataset key is not deferred. Publishes `created` for an actor.
    def create_dataset_version(dataset_id, config, id: nil)
      attributes = { dataset_id: dataset_id, version: 1, labeling_configuration: config }
      attributes[:id] = id if id
      attributes[:created_by_id] = auth_context.metadata[:id]

      versions.create(attributes)
    end

    # Insert a template's version 1. Publishes `created` for an actor.
    def create_template_version(template_id, config, id: nil)
      attributes = { template_id: template_id, version: 1, labeling_configuration: config }
      attributes[:id] = id if id
      attributes[:created_by_id] = auth_context.metadata[:id]

      versions.create(attributes)
    end

    # Publishes `dataset:label_config_versions:applied` for a dataset that now
    # points at `version_id`. Called next to a pointer write that is not a move
    # (a new dataset's insert). The repository publishes it on commit.
    def applied(version_id, dataset_id:, via:, previous_version_id: nil, previous_version: nil)
      versions.applied(version_id, dataset_id:, via:, previous_version_id:, previous_version:)
    end

    # ── Shared operations ────────────────────────────────────────────────────

    # A dataset save: the dataset's next own version, then the dataset moves.
    # The base must be the dataset's current version. A config identical to the
    # current version (compared with normalized keys) writes no version and
    # starts no sweep: the current version is returned.
    def save_dataset_version(dataset_id, base_version_id, config)
      datasets.transaction do
        dataset = datasets.lock!(dataset_id)
        reject_stale_base!(base_version_id, dataset.label_config_version_id)
        validate_config!(config)

        current = versions.find!(dataset.label_config_version_id)
        if same_config?(current.labeling_configuration, config)
          current
        else
          id = versions.create(
            dataset_id: dataset_id,
            version: versions.next_version(dataset_id: dataset_id),
            labeling_configuration: config,
            created_by_id: auth_context.metadata[:id]
          )
          move_dataset(dataset_id, id, via: "save")
          versions.find!(id)
        end
      end
    end

    # A template save: the template's next version. The base must be the
    # template's latest version. A config identical to the latest version
    # (compared with normalized keys) writes no version: the latest is returned.
    def save_template_version(template_id, base_version_id, config)
      templates.transaction do
        template = templates.lock!(template_id)
        reject_stale_base!(base_version_id, template.latest_version_id)
        validate_config!(config)

        current = template.latest_version_id && versions.find!(template.latest_version_id)
        if current && same_config?(current.labeling_configuration, config)
          current
        else
          id = versions.create(
            template_id: template_id,
            version: versions.next_version(template_id: template_id),
            labeling_configuration: config,
            created_by_id: auth_context.metadata[:id]
          )
          versions.find!(id)
        end
      end
    end

    # Resolves the config input for a new dataset: a template id (point at its
    # latest version) or a config (own version 1). Returns `[version_id, config]`
    # where exactly one is set.
    def resolve_new_dataset_config(template_id:, config:, project_id:, modality:)
      if template_id
        version = version_for_template_use!(
          template_id, organization_id: organization_id_for(project_id), modality: modality
        )
        [version.id, nil]
      else
        validate_config!(config || {})
        [nil, config || {}]
      end
    end

    # Applies a dataset's config input on edit: a template id (move to its
    # latest version) or a config (own next version). Requires `base_version_id`.
    def apply_dataset_config_input(dataset_id, template_id:, config:, base_version_id:)
      if template_id
        datasets.transaction do
          dataset = datasets.lock!(dataset_id)
          reject_stale_base!(base_version_id, dataset.label_config_version_id)
          version = version_for_template_use!(
            template_id, organization_id: organization_id_for(dataset.project_id), modality: dataset.modality
          )
          move_dataset(dataset_id, version.id, via: "template_selected")
          version
        end
      else
        save_dataset_version(dataset_id, base_version_id, config)
      end
    end

    # The copy rule used by duplicate with labels: when the source dataset is on
    # the latest version of a shared template that isn't archived, the target
    # points at that version; otherwise it gets its own version holding a copy of
    # the source's config. A config that fails the schema is refused.
    def copy_rule(source_dataset, target_modality:)
      version = versions.find!(source_dataset.label_config_version_id)
      template = version.template_id && templates.find(version.template_id)

      if template && !template.archived? && version.version == template.latest_version
        unless template.modality == target_modality
          raise Verse::Error::ValidationFailed, "modality mismatch"
        end

        { point: version.id }
      else
        validate_config!(source_dataset.labeling_configuration)
        { copy: source_dataset.labeling_configuration }
      end
    end

    # Moves a dataset onto a version: the pointer and the generation counter, in
    # the caller's transaction. Then `after_dataset_move` sets `syncing_stats`
    # and queues the sweep job, also in that transaction. Publishes `applied`
    # (with the dataset's previous version) for an actor; `via` names the caller.
    def move_dataset(dataset_id, version_id, via:)
      dataset = datasets.find!(dataset_id)
      previous_version_id = dataset.label_config_version_id
      previous_version = dataset.label_config_version_number

      datasets.no_event do
        datasets.update!(
          dataset_id,
          {
            label_config_version_id: version_id,
            label_config_generation: Sequel[:label_config_generation] + 1
          }
        )
      end

      versions.applied(
        version_id, dataset_id:, via:, previous_version_id:, previous_version:
      )

      generation = datasets.label_config_generation(dataset_id)
      after_dataset_move(dataset_id, version_id, generation)
    end

    # Every move is the same: set `syncing_stats`/`syncing_stats_at` and queue a
    # sweep job for the new generation, in the move's transaction. The job is
    # queued through `Jobs::Service#create` in the system context (the jobs table
    # is system-only and moves run as the user), which fills `status`,
    # `retry_count` and `scheduled_at`. Verse repositories share the thread's
    # connection, so the insert is part of the move's transaction, and the
    # `created` event that wakes the scheduler is published after commit.
    def after_dataset_move(dataset_id, version_id, generation)
      datasets.no_event do
        datasets.update!(dataset_id, { syncing_stats: true, syncing_stats_at: Time.now })
      end

      jobs.create(
        "LabelConfig::SweepJob",
        arguments: { dataset_id: dataset_id, version_id: version_id, generation: generation }
      )
    end

    # Raises unless the config passes the schema. A config that fails it (a
    # backfilled one) can't be copied, applied or used to create a dataset. The
    # schema errors are appended so the caller can see why.
    def validate_config!(config)
      errors = LabelingConfigSchema.errors(config || {})
      return if errors.empty?

      raise Verse::Error::ValidationFailed, "fix the config first: #{errors.join("; ")}"
    end

    private

    # Locks the template FOR SHARE and checks it can be used by a dataset: same
    # organization as the dataset's project, not archived, same modality, and its
    # latest version passes the schema. Returns the latest version record.
    def version_for_template_use!(template_id, organization_id:, modality:)
      template = templates.lock_for_share!(template_id)

      unless template.organization_id.to_s == organization_id.to_s
        raise Verse::Error::ValidationFailed, "the template belongs to another organization"
      end
      raise Verse::Error::ValidationFailed, "the template is archived" if template.archived?
      unless template.modality == modality
        raise Verse::Error::ValidationFailed, "modality mismatch"
      end

      version = versions.latest_for_template(template_id)
      raise Verse::Error::ValidationFailed, "the template has no version" unless version

      validate_config!(version.labeling_configuration)
      version
    end

    # Checks every locked target against the template: the expected current
    # version, the organization and the modality. Raises before any move.
    def validate_targets!(locked, targets, template)
      locked.each do |dataset|
        expected = targets.find { |target| target[:id] == dataset.id }[:expected_version_id]
        if expected && expected != dataset.label_config_version_id
          raise Verse::Error::ValidationFailed, "the dataset moved since the version was loaded"
        end
        unless organization_id_for(dataset.project_id).to_s == template.organization_id.to_s
          raise Verse::Error::ValidationFailed, "the template belongs to another organization"
        end
        unless dataset.modality == template.modality
          raise Verse::Error::ValidationFailed, "modality mismatch"
        end
      end
    end

    def lock_targets!(targets)
      ids = targets.map { |target| target[:id] }
      locked = datasets.lock_all!(ids)

      if locked.size != ids.uniq.size
        raise Verse::Error::NotFound, "Dataset not found or not updatable"
      end

      locked
    end

    def reject_stale_base!(base_version_id, current_version_id)
      return if base_version_id == current_version_id

      raise Verse::Error::ValidationFailed, "the version moved since it was loaded"
    end

    # Whether two configs are equal, comparing normalized keys (the stored config
    # comes back with symbolized keys, the incoming one with string keys).
    def same_config?(current, incoming)
      AnnotationDiff.normalize(current || {}) == AnnotationDiff.normalize(incoming || {})
    end

    def organization_id_for(project_id)
      projects.find!(project_id).organization_id
    end

    def normalize_targets(targets)
      Array(targets).map do |target|
        id = target[:id] || target["id"]
        expected = target[:expected_version_id] || target["expected_version_id"]
        { id: id, expected_version_id: expected }
      end
    end
  end
end

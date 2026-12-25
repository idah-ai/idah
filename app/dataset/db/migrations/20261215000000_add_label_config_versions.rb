# frozen_string_literal: true

# Label configuration versioning, part 1: the versions table and the new
# columns. The backfill and the legacy-column rename live in the next migration
# (20261215000001). Configs move out of `datasets.labeling_configuration` and
# `label_config_templates.labeling_configuration` into `label_config_versions`;
# the repositories compute `labeling_configuration` from the versions.
Sequel.migration do
  up do
    # Archived templates are hidden and can't be applied, but keep their
    # versions and their datasets.
    alter_table(:label_config_templates) do
      add_column :archived_at, DateTime, null: true
    end

    # A version belongs to exactly one owner: a shared template or one dataset.
    create_table(:label_config_versions) do
      column :id, :uuid, primary_key: true, default: Sequel.lit("uuid_generate_v7()")

      foreign_key :template_id, :label_config_templates, type: :bigint, null: true, on_delete: :restrict
      foreign_key :dataset_id, :datasets, type: :uuid, null: true, on_delete: :cascade

      column :version, Integer, null: false
      # The only stored copy of a config; never changes.
      column :labeling_configuration, :jsonb, null: false
      column :created_by_id, :bigint, null: true
      column :created_at, DateTime, null: false, default: Sequel::CURRENT_TIMESTAMP

      constraint(:label_config_versions_one_owner, Sequel.lit("(template_id IS NULL) <> (dataset_id IS NULL)"))

      index %i[template_id version], unique: true, where: Sequel.~(template_id: nil)
      index %i[dataset_id version], unique: true, where: Sequel.~(dataset_id: nil)
    end

    alter_table(:datasets) do
      # NOT NULL after the backfill. Deferred because a new dataset and its own
      # version 1 reference each other and are inserted in one transaction.
      # `add_foreign_key` adds the column itself.
      add_foreign_key :label_config_version_id,
                      :label_config_versions,
                      key: :id,
                      type: :uuid,
                      deferrable: true
      add_column :label_config_generation, Integer, null: false, default: 0
    end

    # For the template screen's datasets per version and for the key check when
    # a dataset's own versions are deleted.
    add_index :datasets, :label_config_version_id

    alter_table(:annotations) do
      # Last version the annotation passed; no FK, history outlives the version.
      add_column :label_config_version_id, :uuid, null: true
      # Version the issues were computed against; null = never checked.
      add_column :label_config_checked_version_id, :uuid, null: true
      add_column :label_config_issues, :jsonb, null: true
      # Any error-severity issue in that check; null = never checked.
      add_column :label_config_has_errors, TrueClass, null: true
    end
  end

  down do
    alter_table(:annotations) do
      drop_column :label_config_has_errors
      drop_column :label_config_issues
      drop_column :label_config_checked_version_id
      drop_column :label_config_version_id
    end

    drop_index :datasets, :label_config_version_id

    alter_table(:datasets) do
      drop_column :label_config_generation
      drop_column :label_config_version_id
    end

    drop_table(:label_config_versions)

    alter_table(:label_config_templates) do
      drop_column :archived_at
    end
  end
end

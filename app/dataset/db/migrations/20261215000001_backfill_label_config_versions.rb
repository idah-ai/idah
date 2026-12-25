# frozen_string_literal: true

# Label configuration versioning, part 2: backfill and the legacy-column
# rename. Every template gets a template-owned version 1 and every dataset gets
# its own version 1, both holding the config that was in `labeling_configuration`.
# Then `labeling_configuration` is renamed to `labeling_configuration_legacy`
# (nullable) on both tables; nothing reads or writes it after this migration.
#
# Configs that fail the step-1 schema are kept as is and counted (logged); they
# stay usable only by the dataset or template that already holds them.
Sequel.migration do
  up do
    # 1. Each template -> a template-owned version 1 with its current config.
    run <<~SQL
      INSERT INTO label_config_versions (id, template_id, version, labeling_configuration, created_at)
      SELECT uuid_generate_v7(), id, 1, labeling_configuration, now()
      FROM label_config_templates;
    SQL

    # 2. Each dataset -> its own version 1 with its current config, and points to it.
    run <<~SQL
      INSERT INTO label_config_versions (id, dataset_id, version, labeling_configuration, created_at)
      SELECT uuid_generate_v7(), id, 1, labeling_configuration, now()
      FROM datasets;
    SQL

    # The datasets user triggers would bump updated_at on every dataset and
    # project, so disable them for the backfill. The dataset -> version key is
    # DEFERRABLE INITIALLY DEFERRED, so the UPDATE queues a deferred check that
    # blocks ALTER TABLE ... SET NOT NULL until it fires; SET CONSTRAINTS ALL
    # IMMEDIATE fires it now, before the triggers are re-enabled.
    run "ALTER TABLE datasets DISABLE TRIGGER USER"
    run <<~SQL
      UPDATE datasets d
      SET label_config_version_id = v.id
      FROM label_config_versions v
      WHERE v.dataset_id = d.id AND v.version = 1;
    SQL
    run "SET CONSTRAINTS ALL IMMEDIATE"
    run "ALTER TABLE datasets ENABLE TRIGGER USER"

    alter_table(:datasets) do
      set_column_not_null :label_config_version_id
    end

    # Count (don't reject) configs that fail the schema. Guarded so a standalone
    # migration run without the app booted still works.
    if defined?(LabelingConfigSchema)
      invalid = from(:label_config_versions).select_map(:labeling_configuration).count do |config|
        !LabelingConfigSchema.valid?(config)
      end
      if invalid.positive?
        Verse.logger&.warn(
          "label_config_versions backfill: #{invalid} config(s) fail the schema and are kept as is"
        )
      end
    end

    # 3. Rename the legacy columns and make them nullable.
    alter_table(:datasets) do
      rename_column :labeling_configuration, :labeling_configuration_legacy
      set_column_allow_null :labeling_configuration_legacy
    end

    alter_table(:label_config_templates) do
      rename_column :labeling_configuration, :labeling_configuration_legacy
      set_column_allow_null :labeling_configuration_legacy
    end
  end

  down do
    # Copy each dataset's current version config back into the legacy column.
    # The UPDATE does not touch the deferred key, so no pending event is queued;
    # the user triggers are disabled only to avoid bumping updated_at.
    run "ALTER TABLE datasets DISABLE TRIGGER USER"
    run <<~SQL
      UPDATE datasets d
      SET labeling_configuration_legacy = v.labeling_configuration
      FROM label_config_versions v
      WHERE v.id = d.label_config_version_id;
    SQL
    run "ALTER TABLE datasets ENABLE TRIGGER USER"

    # Copy each template's latest version config back into the legacy column.
    run "ALTER TABLE label_config_templates DISABLE TRIGGER USER"
    run <<~SQL
      UPDATE label_config_templates t
      SET labeling_configuration_legacy = v.labeling_configuration
      FROM label_config_versions v
      WHERE v.template_id = t.id
        AND v.version = (SELECT MAX(version) FROM label_config_versions WHERE template_id = t.id);
    SQL
    run "ALTER TABLE label_config_templates ENABLE TRIGGER USER"

    alter_table(:datasets) do
      rename_column :labeling_configuration_legacy, :labeling_configuration
      set_column_not_null :labeling_configuration
    end

    alter_table(:label_config_templates) do
      rename_column :labeling_configuration_legacy, :labeling_configuration
      set_column_not_null :labeling_configuration
    end

    alter_table(:datasets) do
      set_column_allow_null :label_config_version_id
    end
  end
end

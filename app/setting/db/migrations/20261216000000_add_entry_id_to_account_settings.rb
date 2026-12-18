# frozen_string_literal: true

Sequel.migration do
  up do
    alter_table(:account_settings) do
      add_column :entry_id, :uuid
      drop_index %i[account_id key plugin]
      add_index %i[account_id key plugin],
                unique: true,
                name: :account_settings_global_unique,
                where: Sequel.lit("entry_id IS NULL")
      add_index %i[entry_id account_id key plugin],
                unique: true,
                name: :account_settings_entry_unique,
                where: Sequel.lit("entry_id IS NOT NULL")
    end
  end

  down do
    # Entry preferences have no equivalent in the original schema.
    self[:account_settings].exclude(entry_id: nil).delete
    alter_table(:account_settings) do
      drop_index %i[entry_id account_id key plugin], name: :account_settings_entry_unique
      drop_index %i[account_id key plugin], name: :account_settings_global_unique
      add_index %i[account_id key plugin], unique: true
      drop_column :entry_id
    end
  end
end

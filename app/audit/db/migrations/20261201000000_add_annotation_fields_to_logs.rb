# frozen_string_literal: true

Sequel.migration do
  change do
    add_column :logs, :update_count, Integer, null: true

    # Composite index for the 5-minute-window annotation update upsert
    add_index :logs,
              [:actor_account_id, :resource_id, :event_timestamp],
              name: :idx_logs_annotation_update_upsert
  end
end

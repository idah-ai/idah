# frozen_string_literal: true

Sequel.migration do
  # CREATE/DROP INDEX CONCURRENTLY cannot run inside a transaction block.
  # `logs` gets a write for every action, so the index must be built without
  # blocking audit inserts while it runs.
  no_transaction

  up do
    # Generic per-row metadata. Holds the annotation-update aggregation's
    # `update_count` / `last_event_at`
    add_column :logs, :metadata, :jsonb, null: false, default: Sequel.lit("'{}'::jsonb")

    # Composite index for the 5-minute-window annotation update upsert.
    # Still covers the range lookup (event_timestamp >= start AND < start +
    # 5.minutes) since it is a leading-columns range scan.
    add_index :logs,
              [:actor_account_id, :resource_id, :event_timestamp],
              name: :idx_logs_annotation_update_upsert,
              concurrently: true
  end

  down do
    drop_column :logs, :metadata
    drop_index :logs,
               nil,
               name: :idx_logs_annotation_update_upsert,
               concurrently: true,
               if_exists: true
  end
end

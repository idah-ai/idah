# frozen_string_literal: true

# Webhook delivery jobs, with uuid_generate_v7() for their ids.
Sequel.migration do
  function_origin = "Created by Notification migration 20261012000001"

  up do
    # Leave a pre-existing UUID function intact.
    unless get(Sequel.lit("to_regprocedure('uuid_generate_v7()') IS NOT NULL"))
      # Credits goes to:
      # https://gist.githubusercontent.com/kjmph/5bd772b2c2df145aa645b837da7eca74/raw/3c410c9dfae89d1dfbcf4202f21974e2d30ed1d7/A_UUID_v7_for_Postgres.sql
      run <<~SQL
        -- Based off IETF draft, https://datatracker.ietf.org/doc/draft-peabody-dispatch-new-uuid-format/
        create function uuid_generate_v7()
        returns uuid
        as $$
        begin
          -- use random v4 uuid as starting point (which has the same variant we need)
          -- then overlay timestamp
          -- then set version 7 by flipping the 2 and 1 bit in the version 4 string
          return encode(
            set_bit(
              set_bit(
                overlay(uuid_send(gen_random_uuid())
                        placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
                        from 1 for 6
                ),
                52, 1
              ),
              53, 1
            ),
            'hex')::uuid;
        end
        $$
        language plpgsql
        volatile;
      SQL
      run "COMMENT ON FUNCTION uuid_generate_v7() IS #{literal(function_origin)}"
    end

    create_table(:jobs) do
      column :id, :uuid, primary_key: true, default: Sequel.lit("uuid_generate_v7()")

      column :job_class, String, null: false, index: true
      column :arguments, :jsonb, text: true, null: false

      column :priority, Integer, null: false, default: 0, index: true

      column :status, String, null: false, index: true, default: "pending"
      column :progress, Float, null: false, default: 0.0 # from 0.0 to 1.0
      column :retry_count, Integer, null: false, default: 0

      column :unicity,
             String,
             null: true,
             unique: true,
             comment: "Unique identifier for the job, used to prevent duplicate jobs."

      column :error, String

      column :scheduled_at, DateTime, null: false, index: true

      foreign_key :webhook_id, :webhooks, type: :bigint, null: true, on_delete: :cascade, index: true
      column :http_code, Integer
      column :response, String

      Migration::Timestamps.timestamps(self)
    end
    Migration::Timestamps.trg_updated_at(self, :jobs)
  end

  down do
    drop_table(:jobs)

    # An unmarked function may predate this migration or a prior version of it.
    owned_unused_function = fetch(<<~SQL, function_origin).any?
      SELECT 1 FROM pg_proc
      WHERE oid = to_regprocedure('uuid_generate_v7()')
        AND pg_get_userbyid(proowner) = current_user
        AND obj_description(oid, 'pg_proc') = ?
        AND NOT EXISTS (
          SELECT 1 FROM pg_depend
          WHERE refclassid = 'pg_proc'::regclass AND refobjid = pg_proc.oid
        )
    SQL
    run "DROP FUNCTION uuid_generate_v7() RESTRICT" if owned_unused_function
  end
end

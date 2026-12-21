# frozen_string_literal: true

# Repair history rows written by the label-config sweep before it wrapped its
# change in a list. `sweep_write` inserted `["~", path, old, new]` where every
# other writer stores a list of changes `[["~", path, old, new]]`, so the
# history card threw on those rows. Wrap the flat rows in a list.
#
# `down` is a documented no-op: the flat shape is the bug, and a repaired row
# can't be told apart from a row that was always correct.
Sequel.migration do
  up do
    run <<~SQL
      UPDATE annotation_changes
      SET changes = jsonb_build_array(changes)
      WHERE jsonb_typeof(changes->0) = 'string'
    SQL
  end

  down do
    # No-op: see the note above.
  end
end

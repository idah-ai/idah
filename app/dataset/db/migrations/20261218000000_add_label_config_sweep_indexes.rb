# frozen_string_literal: true

# Indexes for the label-config check sweep and the dataset-level counts.
#
# 1. The sweep reads a dataset's live annotations in id order, one batch at a
#    time (`WHERE dataset_id = ? AND deleted_at IS NULL AND id > ? ORDER BY id
#    LIMIT n FOR UPDATE`). Without a composite index Postgres would scan the
#    dataset's rows and sort them on every batch.
# 2. The entries page reads the dataset's valid / invalid / unchecked annotation
#    counts live from the check columns. The partial index covers that count.
Sequel.migration do
  up do
    add_index :annotations,
              %i[dataset_id id],
              where: Sequel.lit("deleted_at IS NULL"),
              name: :idx_annotations_dataset_id_id_live

    add_index :annotations,
              %i[dataset_id label_config_checked_version_id label_config_has_errors],
              where: Sequel.lit("deleted_at IS NULL"),
              name: :idx_annotations_dataset_label_config_check_live
  end

  down do
    drop_index :annotations,
               %i[dataset_id label_config_checked_version_id label_config_has_errors],
               name: :idx_annotations_dataset_label_config_check_live
    drop_index :annotations, %i[dataset_id id], name: :idx_annotations_dataset_id_id_live
  end
end

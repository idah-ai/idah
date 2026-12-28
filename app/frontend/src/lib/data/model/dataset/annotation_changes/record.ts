import { field, Record, RecordFactory, type } from "@/data/model/Record";
import { createBackendDataSource } from "@/data/BackendDataSource";

import type { ILabelConfigVersionLabel } from "@/plugin/v2/types";

/** One change entry: [op, path, old, new] as recorded by the backend. */
export type AnnotationChangeEntry = ["+" | "-" | "~", string, unknown, unknown];

@type("dataset:annotation_changes")
export class AnnotationChangeRecord extends Record {
  @field() public annotation_id!: string;
  @field() public entry_id!: string;
  @field() public project_id!: string;
  @field() public account_id!: number | null;
  @field() public account_email!: string | null;

  @field() public op!: "baseline" | "created" | "updated" | "deleted" | "restored";
  @field() public version!: number;
  @field() public changes!: AnnotationChangeEntry[];

  /** The label-config versions this row references, resolved by the backend. */
  @field() public label_config_versions!: { [id: string]: ILabelConfigVersionLabel } | null;

  @field() public changed_at!: Date;
}

RecordFactory.registerTypes(AnnotationChangeRecord);

export const annotationChangesBackendDataSource = createBackendDataSource(
  AnnotationChangeRecord,
  `/api/v1/dataset/annotation_changes`,
);

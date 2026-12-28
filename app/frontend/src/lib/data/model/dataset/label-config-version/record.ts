import { createBackendDataSource, resourcePath } from "@/data/BackendDataSource";
import { parseSingleElementError, parseSingleElementReturn } from "@/data/model/json_api";
import { field, Record, RecordFactory, type } from "@/data/model/Record";

import type { RecordResponse } from "@/data/model/types";
import type { IConfig } from "@/plugin/v2/types";

/**
 * An immutable label configuration version. A version belongs to exactly one
 * owner: a shared template (`template_id`) or one dataset (`dataset_id`).
 * A save creates the owner's next version; an apply moves datasets onto a
 * template's latest version.
 */
@type("dataset:label_config_versions")
export class LabelConfigVersionRecord extends Record {
  @field() public readonly template_id!: number | null;
  @field() public readonly dataset_id!: string | null;
  @field() public readonly version!: number;
  @field() public labeling_configuration!: IConfig;
  @field() public readonly created_by_id!: number | null;
  @field() public readonly created_at!: Date;

  /** Input-only: the version a save is based on (optimistic save). Reads null. */
  @field() public base_version_id!: string | null;
}

RecordFactory.registerTypes(LabelConfigVersionRecord);

export const labelConfigVersionBasePath: string = `/api/v1/dataset/label_config_versions`;

/** One dataset an apply targets, with the version the caller last saw it on. */
export interface ApplyTarget {
  id: string;
  expected_version_id?: string | null;
}

interface LabelConfigVersionsCustomMethods {
  /** Move datasets onto a template's latest version. */
  apply(versionId: string, targets: ApplyTarget[]): Promise<RecordResponse<LabelConfigVersionRecord>>;
}

export const labelConfigVersionDataSource = createBackendDataSource<
  LabelConfigVersionRecord,
  LabelConfigVersionsCustomMethods
>(LabelConfigVersionRecord, labelConfigVersionBasePath, {
  async apply(versionId: string, targets: ApplyTarget[]): Promise<RecordResponse<LabelConfigVersionRecord>> {
    const res = await fetch(`${resourcePath(labelConfigVersionBasePath, versionId)}/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ datasets: targets }),
    });

    const body = await res.json();

    if (body && body.errors) {
      return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
    }

    if (body && body.data) return Promise.resolve(parseSingleElementReturn<LabelConfigVersionRecord>(body));

    throw "No body returned";
  },
});

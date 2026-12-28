import { createBackendDataSource, resourcePath } from "@/data/BackendDataSource";
import { clearCache } from "@/data/Cache";
import { parseSingleElementError, parseSingleElementReturn } from "@/data/model/json_api";
import { field, Record, RecordFactory, relationship, type } from "@/data/model/Record";

import { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";

import type { RecordResponse } from "@/data/model/types";
import type { IConfig } from "@/plugin/v2/types";

@type("dataset:label_config_templates")
export class LabelConfigTemplateRecord extends Record {
  @field() public readonly organization_id!: string;

  @field() public name!: string;
  @field() public labeling_configuration!: IConfig;
  @field() public modality!: string;

  /** The template's highest version number, and that version's id. */
  @field() public readonly latest_version!: number | null;
  @field() public readonly latest_version_id!: string | null;

  /** The schema errors of the latest version's config (empty when it passes). */
  @field() public readonly label_config_schema_errors!: Array<string>;

  @field() public readonly created_by_id!: string;
  @field() public readonly updated_by_id!: string;

  @field() public readonly created_at!: Date;
  @field() public readonly updated_at!: Date;

  @field() public readonly archived_at!: Date | null;

  /** Input-only: the version a save is based on (optimistic save). Reads null. */
  @field() public base_version_id!: string | null;
  /** Input-only: Save as template copies this dataset's current config. Reads null. */
  @field() public source_dataset_id!: string | null;

  @relationship() public versions!: LabelConfigVersionRecord[];

  public get archived(): boolean {
    return this.archived_at != null;
  }

  /** Whether the latest version's config fails the schema (so it can't be applied). */
  public get latestVersionInvalid(): boolean {
    return (this.label_config_schema_errors?.length ?? 0) > 0;
  }
}

RecordFactory.registerTypes(LabelConfigTemplateRecord);

export const labelConfigTemplateBasePath: string = `/api/v1/dataset/label_config_templates`;

interface LabelConfigTemplatesCustomMethods {
  unarchive(id: string): Promise<RecordResponse<LabelConfigTemplateRecord>>;
}

export const labelConfigTemplateDataSource = createBackendDataSource<
  LabelConfigTemplateRecord,
  LabelConfigTemplatesCustomMethods
>(LabelConfigTemplateRecord, labelConfigTemplateBasePath, {
  async unarchive(id: string): Promise<RecordResponse<LabelConfigTemplateRecord>> {
    const res = await fetch(`${resourcePath(labelConfigTemplateBasePath, id)}/unarchive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    const body = await res.json();

    if (body && body.errors) {
      return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
    }

    if (body && body.data) {
      // The list and record caches still hold the archived template; clear them so
      // the picker and the "Apply template" list reload it as unarchived.
      clearCache(resourcePath(labelConfigTemplateBasePath, null, undefined));
      clearCache(resourcePath(labelConfigTemplateBasePath, id, undefined));
      return Promise.resolve(parseSingleElementReturn<LabelConfigTemplateRecord>(body));
    }

    throw "No body returned";
  },
});

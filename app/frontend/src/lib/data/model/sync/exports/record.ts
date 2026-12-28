import { createBackendDataSource, resourcePath } from "@/data/BackendDataSource";
import { clearCache } from "@/data/Cache";
import { field, Record, RecordFactory, relationship, type } from "@/data/model/Record";
import { parseSingleElementError, parseSingleElementReturn } from "@/data/model/json_api";
import { Transformers } from "@/data/model/transformers";

import { SyncJobRecord } from "@/data/model/sync/jobs/record";

import type { ExportFormat, ExportOptionValues } from "@/data/model/sync/exports/type";
import type { Hash } from "@/utils/types";

@type("sync:exports")
export class ExportRecord extends Record {
  @field() public job_id!: string;
  @field() public project_id!: string;
  @field() public created_by_id!: number;

  @field() public file_id!: string | null;
  @field() public filename!: string | null;
  @field() public mime_type!: string | null;
  @field() public size!: number;

  @field({ transformer: Transformers.Time }) public created_at!: Date;

  @relationship() public job!: SyncJobRecord[];
}

RecordFactory.registerTypes(ExportRecord);

export const exportsBasePath = `/api/v1/sync/exports`;

export const ExportsBackendDataSource = createBackendDataSource(ExportRecord, exportsBasePath, {
  formats: async (params: { modalities: Array<string> }): Promise<Array<ExportFormat>> => {
    const modalitiesQuery = params.modalities.map((modality) => `modalities[]=${modality}`).join("&");
    const res = await fetch(`${exportsBasePath}/formats?${modalitiesQuery}`, {
      method: "GET",
    });

    const body = await res.json();

    return body as Array<ExportFormat>;
  },
  export: async (params: {
    projectId: string;
    datasetIds: Array<string>;
    entryIds?: Array<string>;
    exporter: string;
    includeMedias: string;
    completedEntries: boolean;
    /** How invalid annotations are exported: include, exclude or exclude_entries. */
    invalidAnnotations?: string;
    /** The format's own options (see `ExportFormat.options`). */
    options?: ExportOptionValues;
  }) => {
    const {
      projectId,
      datasetIds,
      exporter,
      includeMedias,
      completedEntries,
      invalidAnnotations,
      entryIds,
      options = {},
    } = params;
    const res = await fetch(`${exportsBasePath}/export`, {
      method: "POST",
      body: JSON.stringify({
        project_id: projectId,
        dataset_ids: datasetIds,
        ...(entryIds && entryIds.length > 0 ? { entry_ids: entryIds } : {}),
        exporter: exporter,
        options: {
          ...options,
          include_medias: includeMedias,
          completed_entries: completedEntries,
          ...(invalidAnnotations ? { invalid_annotations: invalidAnnotations } : {}),
        },
      }),
      headers: { "Content-Type": "application/vnd.api+json" },
    });

    const body = await res.json();

    // Cache Management
    const cacheIndexKey = resourcePath(exportsBasePath, null, undefined);
    clearCache(cacheIndexKey);

    if (body && body.errors) {
      if (body.errors.length > 0) {
        body.errors.forEach((err: Hash) => {
          console.error(`Error assigning entry: ${err.title} - ${err.detail}`, err);
        });
      }

      return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
    }

    if (body.data) return Promise.resolve(parseSingleElementReturn<ExportRecord>(body));

    throw "No data returned";
  },
});

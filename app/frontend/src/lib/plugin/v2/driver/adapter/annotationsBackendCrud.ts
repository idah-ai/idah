// ── RPC client for annotation mutations ─────────────────────────────────

import { JsonRpcDatasource } from "@/data/jsonrpc";
import { annotationsBackendDataSource, type AnnotationRecord } from "@/data/model/dataset/annotations/record";
import type {
  IAnnotationRecord,
  IAnnotationsDriverV2,
  IChangesQuery,
  IChangesResult,
  IFilter,
  ILabelConfigCheckUpdate,
} from "../../types";
import type { ICrudDriver } from "./idb-driver";
import { createChangesAdapter, type ChangesAdapter } from "./changes";
import { labelConfigCheckFieldsFromResponse } from "./write-response";

// ── Helpers ──────────────────────────────────────────────────────────────

/** Server-side limit for one `write_shapes` call (Annotation::Service). */
const ENTRIES_PER_WRITE = 1000;

function annotationRecordToV2(rec: AnnotationRecord): IAnnotationRecord {
  return {
    id: rec.id,
    shape_type: rec.shape_type,
    shape_args: rec.shape_args as Record<string, unknown>,
    category: rec.category,
    properties: rec.properties as Record<string, unknown>,
    metadata: rec.metadata,
    deleted_at: rec.deleted_at,
    deleted_by_id: rec.deleted_by_id,
    created_by_id: rec.created_by_id,
    created_at: rec.created_at,
    updated_at: rec.updated_at,
    version: rec.version,
    label_config_version_id: rec.label_config_version_id,
    label_config_checked_version_id: rec.label_config_checked_version_id,
    label_config_issues: rec.label_config_issues,
    label_config_has_errors: rec.label_config_has_errors,
  };
}

export function createBackendCrudDriver(entryId: string, rpc: JsonRpcDatasource): ICrudDriver<IAnnotationRecord> {
  return {
    async list(params): Promise<{ data: IAnnotationRecord[] }> {
      const filters: Record<string, unknown> = { ...params.filters };
      const res = await annotationsBackendDataSource.list({
        filters,
        pagination: params.pagination,
        sort: params.sort,
        noCache: true,
      });
      return { data: res.data.map(annotationRecordToV2) };
    },

    async create(record: IAnnotationRecord): Promise<IAnnotationRecord> {
      const result = await rpc.call({
        method: "create",
        params: {
          id: record.id,
          entry_id: entryId,
          shape_type: record.shape_type,
          shape_args: record.shape_args,
          category: record.category,
          properties: record.properties,
          metadata: record.metadata,
        },
      });
      return result as unknown as IAnnotationRecord;
    },

    async update(id: string, data: Partial<IAnnotationRecord>): Promise<unknown> {
      const payload: Record<string, unknown> = {};
      if (data.shape_type) payload["shape_type"] = data.shape_type;
      if (data.shape_args) payload["shape_args"] = data.shape_args;
      if (data.category) payload["category"] = data.category;
      if (data.properties) payload["properties"] = data.properties;
      if (data.metadata) payload["metadata"] = data.metadata;

      return await rpc.call({
        method: "update",
        params: { id, entry_id: entryId, ...payload },
      });
    },

    async delete(id: string): Promise<void> {
      await rpc.call({
        method: "delete",
        params: { id, entry_id: entryId },
      });
    },

    async restore(id: string): Promise<void> {
      await rpc.call({
        method: "restore",
        params: { id, entry_id: entryId },
      });
    },

    async setShape(annotationId: string, key: string, value: object | null): Promise<unknown> {
      return await rpc.call({
        method: "write_shape",
        params: { annotation_id: annotationId, key, value: value ?? null },
      });
    },

    async setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<unknown> {
      // One write_shapes call per up-to-1000-entry chunk: a stroke becomes one
      // change on the server (one version, one history row). Above the server
      // limit, split into calls of 1000, one version each.
      let response: unknown = undefined;
      for (let i = 0; i < entries.length; i += ENTRIES_PER_WRITE) {
        const chunk = entries.slice(i, i + ENTRIES_PER_WRITE);
        response = await rpc.call({
          method: "write_shapes",
          params: {
            annotation_id: annotationId,
            entries: chunk.map(({ key, value }) => ({ key, value: value ?? null })),
          },
        });
      }
      return response;
    },
  };
}

// ─── Fallback: direct backend annotations (when IDB is unavailable) ─────

/**
 * Fallback annotations driver used when IndexedDB is unavailable (SSR).
 * Also accepts the shared RPC instance for consistency — though in SSR
 * contexts this driver is typically replaced entirely.
 */
export class AnnotationsDriverAdapter implements IAnnotationsDriverV2 {
  private virtualFields = new Map<string, (ann: IAnnotationRecord) => unknown>();
  private changesAdapter: ChangesAdapter;

  constructor(
    private entryId: string,
    private rpc: JsonRpcDatasource,
    changes?: ChangesAdapter,
    private onWriteResponse?: (response: unknown) => void,
    private onLabelConfigCheckUpdated?: (update: ILabelConfigCheckUpdate) => void,
  ) {
    this.changesAdapter = changes ?? createChangesAdapter(entryId);
  }

  /** Hand a create/update response's check fields to the caller (no local cache here). */
  private emitCheckUpdate(id: string, response: unknown): void {
    const fields = labelConfigCheckFieldsFromResponse(response);
    if (fields) this.onLabelConfigCheckUpdated?.({ id, ...fields });
  }

  registerField(name: string, fn: (ann: IAnnotationRecord) => unknown): void {
    this.virtualFields.set(name, fn);
  }

  async fetch(filter?: IFilter): Promise<IAnnotationRecord[]> {
    const filters: Record<string, unknown> = { deleted: "false" };
    if (filter) {
      for (const [key, val] of Object.entries(filter)) {
        if (key === "entry_id") {
          filters["entry_id"] = val;
        } else if (key === "deleted") {
          // The backend treats any value other than "true" as live only, so
          // "all" must send no `deleted` filter at all to include tombstones.
          if (val === "true") {
            filters["deleted"] = "true";
          } else if (val !== "all") {
            filters["deleted"] = "false";
          } else {
            delete filters["deleted"];
          }
        } else if (typeof val === "object" && !Array.isArray(val)) {
          const op = val as Record<string, unknown>;
          if (op.eq !== undefined) filters[key] = op.eq;
          if (op.gt !== undefined) filters[`${key}__gt`] = op.gt;
          if (op.gte !== undefined) filters[`${key}__gte`] = op.gte;
          if (op.lt !== undefined) filters[`${key}__lt`] = op.lt;
          if (op.lte !== undefined) filters[`${key}__lte`] = op.lte;
          if (op.neq !== undefined) filters[`${key}__neq`] = op.neq;
        } else {
          filters[key] = val;
        }
      }
    }

    filters["entry_id"] = this.entryId;
    const itemsPerPage = 100;
    const records: IAnnotationRecord[] = [];
    for (let page = 1; ; page++) {
      const res = await annotationsBackendDataSource.list({
        filters,
        pagination: { page, itemsPerPage },
        sort: ["id"],
        noCache: true,
      });
      records.push(...res.data.map(annotationRecordToV2));
      if (res.data.length < itemsPerPage) break;
    }
    return records;
  }

  async update(id: string, data: Partial<IAnnotationRecord>): Promise<void> {
    const payload: Record<string, unknown> = {};
    if (data.shape_type) payload["shape_type"] = data.shape_type;
    if (data.shape_args) payload["shape_args"] = data.shape_args;
    if (data.category) payload["category"] = data.category;
    if (data.properties) payload["properties"] = data.properties;
    if (data.metadata) payload["metadata"] = data.metadata;

    const response = await this.rpc.call({ method: "update", params: { id, entry_id: this.entryId, ...payload } });
    this.onWriteResponse?.(response);
    this.emitCheckUpdate(id, response);
  }

  async delete(id: string): Promise<void> {
    await this.rpc.call({ method: "delete", params: { id, entry_id: this.entryId } });
  }

  async restore(id: string): Promise<void> {
    await this.rpc.call({ method: "restore", params: { id, entry_id: this.entryId } });
  }

  async create(data: IAnnotationRecord): Promise<IAnnotationRecord> {
    const result = await this.rpc.call({
      method: "create",
      params: {
        id: data.id,
        entry_id: this.entryId,
        shape_type: data.shape_type,
        shape_args: data.shape_args,
        category: data.category,
        properties: data.properties,
        metadata: data.metadata,
      },
    });
    this.onWriteResponse?.(result);
    this.emitCheckUpdate(data.id, result);
    return result as unknown as IAnnotationRecord;
  }

  async setShape(annotationId: string, key: string, value: object | null): Promise<void> {
    const response = await this.rpc.call({
      method: "write_shape",
      params: { annotation_id: annotationId, key, value: value ?? null },
    });
    this.onWriteResponse?.(response);
  }

  async setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<void> {
    for (let i = 0; i < entries.length; i += ENTRIES_PER_WRITE) {
      const chunk = entries.slice(i, i + ENTRIES_PER_WRITE);
      const response = await this.rpc.call({
        method: "write_shapes",
        params: {
          annotation_id: annotationId,
          entries: chunk.map(({ key, value }) => ({ key, value: value ?? null })),
        },
      });
      this.onWriteResponse?.(response);
    }
  }

  // ── Annotation change history (delegated to the shared adapter) ──

  changes(query?: IChangesQuery): Promise<IChangesResult> {
    return this.changesAdapter.changes(query);
  }

  version(id: string, version: number): Promise<IAnnotationRecord> {
    return this.changesAdapter.version(id, version) as Promise<IAnnotationRecord>;
  }
}

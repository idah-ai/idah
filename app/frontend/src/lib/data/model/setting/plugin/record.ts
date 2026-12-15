import { createBackendDataSource, resourcePath } from "@/data/BackendDataSource";
import { clearCache } from "@/data/Cache";
import { parseSingleElementError } from "@/data/model/json_api";
import { field, Record, RecordFactory, type } from "@/data/model/Record";

import type {
  DatasetConfigSchema,
  Modalities,
  ModalityShapes,
  ModalityTagging,
  Plugins,
} from "@/data/model/setting/plugin/types";
import type { Hash } from "@/utils/types";

@type("setting:plugins")
export class PluginRecord extends Record {
  @field() public source_type!: string;
  @field() public source_path!: string;
  @field() public name!: string;
  @field() public description!: string;
  @field() public version!: string;
  @field() public created_at!: Date;
  @field() public updated_at!: Date;
}

RecordFactory.registerTypes(PluginRecord);

const base_path = `/api/v1/setting/plugins`;

export const pluginsBackendDataSource = createBackendDataSource(PluginRecord, base_path, {
  modalities: async (): Promise<{ modalities: Modalities; plugins: Plugins }> => {
    const res = await fetch(`${base_path}/modalities`);

    const body = await res.json();

    // Cache Management
    const cacheIndexKey = resourcePath(base_path, null, undefined);
    clearCache(cacheIndexKey);

    if (body && body.errors) {
      if (body.errors.length > 0) {
        body.errors.forEach((err: Hash) => {
          console.error(`modalities error: ${err.title} - ${err.detail}`, err);
        });
      }

      return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
    }

    if (body && body.data) {
      return Promise.resolve(body.data);
    }

    throw "No data returned";
  },
  showModality: async (
    modalityName: string,
  ): Promise<{ shapes: ModalityShapes; tagging: ModalityTagging; label: string | null }> => {
    const res = await fetch(`${base_path}/modalities/${modalityName}`, {
      method: "GET",
    });

    const body = await res.json();

    // Cache Management
    const cacheIndexKey = resourcePath(base_path, null, undefined);
    clearCache(cacheIndexKey);

    if (body && body.errors) {
      if (body.errors.length > 0) {
        body.errors.forEach((err: Hash) => {
          console.error(`showModality error: ${err.title} - ${err.detail}`, err);
        });
      }

      return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
    }

    if (body && body.data) {
      return Promise.resolve(body.data);
    }

    throw "No data returned";
  },
  serveAsset: async (pluginName: string, splat: string) => {
    const res = await fetch(`${base_path}/${pluginName}/assets/${splat}`);

    const asset = await res.blob();

    if (!res.ok) {
      throw `Error fetching asset: ${res.status} ${res.statusText}`;
    }

    return asset;
  },
  datasetConfig: async (pluginName: string): Promise<DatasetConfigSchema | null> => {
    const res = await fetch(`${base_path}/${pluginName}/files/dataset_config.json`);

    // 404 — plugin doesn't have a dataset_config.json (no entryPoints.datasetConfig in manifest)
    // 403 — plugin not found in filesystem (e.g. "core"), fallback to DB repo fails auth
    if (res.status === 404 || res.status === 403) return null;
    if (!res.ok) throw `Error fetching dataset config: ${res.status} ${res.statusText}`;

    return res.json();
  },
});

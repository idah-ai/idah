import { format, parseISO } from "date-fns";
import { createBackendDataSource, resourcePath } from "@/data/BackendDataSource";
import { clearCache } from "@/data/Cache";
import { parseSingleElementError, parseSingleElementReturn } from "@/data/model/json_api";
import { field, Record, RecordFactory, relationship, type } from "@/data/model/Record";
import { getDeliveryStatusBadge, isOverdue, type DeliveryStatusBadgeProps } from "@/utils/date";
import { showErrorToast } from "@/utils/error/error.toasts";

import { EntryRecord } from "@/data/model/dataset/entries/record";
import { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";
import { ProjectRecord } from "@/data/model/dataset/projects/project-record";

import type { DataSourceOptions } from "@/data/DataSource";
import {
  type DatasetStatusBadgeProps,
  type DatasetDeliveryBreakdown,
  datasetsStatuses,
} from "@/data/model/dataset/datasets/constants";
import type { RecordResponse } from "@/data/model/types";

import type { Hash } from "@/utils/types";
import type { IConfig, IFeedbackConfig } from "@/plugin/v2/types";

@type("dataset:datasets")
export class DatasetRecord extends Record {
  @field() public name!: string;
  @field() public labels!: Array<string>;
  @field() public modality!: string;
  @field() public labeling_configuration!: IConfig;
  @field() public feedback_configuration!: IFeedbackConfig;
  @field() public workflow_configuration!: Hash;
  @field() public status!: string;
  @field() public progress!: number;
  @field() public entries_total_count!: number;
  @field() public entries_completed_count!: number;
  @field() public readonly syncing_stats!: boolean;
  @field() public updated_at!: Date;
  @field() public created_at!: string;
  @field() public delivery_date!: string | null;

  /** The version the dataset points at, and a counter bumped on every move. */
  @field() public readonly label_config_version_id!: string;
  @field() public readonly label_config_generation!: number;

  /** Computed from the version the dataset points at. */
  @field() public readonly label_config_version_number!: number | null;
  @field() public readonly label_config_version_owner!: "template" | "dataset" | null;
  @field() public readonly label_config_schema_errors!: Array<string>;
  @field() public readonly label_config_newer_version_available!: boolean;

  /** Live valid / invalid / unchecked annotation counts (GET /datasets/:id only). */
  @field() public readonly label_config_valid_count!: number | null;
  @field() public readonly label_config_invalid_count!: number | null;
  @field() public readonly label_config_unchecked_count!: number | null;

  /** Input-only: the version a save is based on (optimistic save). Reads null. */
  @field() public base_version_id!: string | null;
  /** Input-only: point the dataset at this template's latest version. Reads null. */
  @field() public label_config_template_id!: string | null;
  /** Input-only: Save as template copies this dataset's current config. Reads null. */
  @field() public source_dataset_id!: string | null;

  @relationship() public project!: ProjectRecord;
  @relationship() public entries!: EntryRecord[];
  @relationship() public label_config_version!: LabelConfigVersionRecord;

  /** Whether the dataset's current config fails the schema (so it can't spread). */
  public get labelConfigInvalid(): boolean {
    return (this.label_config_schema_errors?.length ?? 0) > 0;
  }

  public get formattedDeliveryDate(): string | null {
    return this.delivery_date ? format(parseISO(this.delivery_date), "MMM dd, yyyy") : null;
  }

  public get deliveryStatusBadge(): DeliveryStatusBadgeProps {
    return getDeliveryStatusBadge(this.delivery_date, this.status === "completed");
  }

  public get statusBadge(): DatasetStatusBadgeProps {
    const defaultBadgeProps: DatasetStatusBadgeProps = {
      label: "Pending",
      value: "pending",
      variant: "outline",
    };

    const foundDatasetStatus = datasetsStatuses.find((s) => s.value === this.status);

    return foundDatasetStatus ?? defaultBadgeProps;
  }

  public get totalFeedbackConfig(): number {
    if (!this.feedback_configuration) return 0;

    return Object.keys(this.feedback_configuration).length;
  }

  public isOverdueOn(today: Date): boolean {
    return this.status !== "completed" && isOverdue(this.delivery_date, today);
  }
}

RecordFactory.registerTypes(DatasetRecord);

export const datasetBasePath: string = `/api/v1/dataset/datasets`;

interface DatasetsCustomMethods {
  deliveryBreakdown(projectId: string, datasetIds: string[], day: string): Promise<DatasetDeliveryBreakdown>;
  duplicate(id: string, payload?: Hash, options?: DataSourceOptions): Promise<RecordResponse<DatasetRecord>>;
  updateFeedbackConfiguration(params: {
    id: string;
    feedbackConfiguration: IFeedbackConfig;
  }): Promise<{ data: IFeedbackConfig }>;
  feedbackKeysInUse(datasetId: string): Promise<{ keys: string[] }>;
}

export const datasetsBackendDataSource = createBackendDataSource<DatasetRecord, DatasetsCustomMethods>(
  DatasetRecord,
  datasetBasePath,
  {
    async deliveryBreakdown(projectId: string, datasetIds: string[], day: string): Promise<DatasetDeliveryBreakdown> {
      const response = await fetch(
        resourcePath(datasetBasePath, "delivery_breakdown", {
          filter: { project_id: projectId, ...(datasetIds.length ? { dataset_id: datasetIds } : {}) },
          day,
        }),
      );
      const body = await response.json().catch((reason) => {
        if (!response.ok) throw parseSingleElementError({ status: response.status, errors: [] });
        throw reason;
      });
      if (!response.ok || body?.errors) {
        throw parseSingleElementError({ status: response.status, errors: body?.errors ?? [] });
      }
      if (!body?.meta) throw new Error("Delivery breakdown unavailable.");
      return body.meta;
    },
    async duplicate(id: string, payload?: Hash, options?: DataSourceOptions): Promise<RecordResponse<DatasetRecord>> {
      // Cache Management
      const cacheIndexKey = resourcePath(datasetBasePath, null, undefined);
      clearCache(cacheIndexKey);

      const out = await fetch(`${resourcePath(datasetBasePath, id)}/duplicate`, {
        method: "POST",
        body: payload ? JSON.stringify(payload) : undefined,
        headers: { "Content-Type": "application/json" },
      });

      const body = await out.json();

      if (body && body.errors) {
        if (body.errors.length > 0 && options?.showErrorToast !== false) {
          body.errors.forEach((err: Hash<string>) => {
            showErrorToast({ title: err.title, message: err.detail, error: err });
          });
        }

        return Promise.reject(parseSingleElementError({ status: out.status, errors: body.errors }));
      }

      if (body && body.data) return Promise.resolve(parseSingleElementReturn<DatasetRecord>(body));

      throw "No body returned";
    },

    updateFeedbackConfiguration: async (params: { id: string; feedbackConfiguration: IFeedbackConfig }) => {
      const { id, feedbackConfiguration } = params;

      const res = await fetch(`${datasetBasePath}/${id}/feedback_configuration`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/vnd.api+json",
        },
        body: JSON.stringify({
          feedback_configuration: feedbackConfiguration,
        }),
      });

      const body = await res.json();

      const datasetIdKey = resourcePath(datasetBasePath, id, undefined);
      clearCache(datasetIdKey);

      if (body && body.errors) {
        if (body.errors.length > 0) {
          body.errors.forEach((err: Hash) => {
            console.error(`Error updating feedback configuration: ${err.title} - ${err.detail}`, err);
          });
        }

        return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
      }

      if (body && body.data) return Promise.resolve(body as { data: IFeedbackConfig });

      throw "No data returned";
    },

    feedbackKeysInUse: async (datasetId: string) => {
      const res = await fetch(`${datasetBasePath}/${datasetId}/feedback_keys_in_use`, {
        method: "GET",
      });

      const body = await res.json();

      if (body && body.errors) {
        if (body.errors.length > 0) {
          body.errors.forEach((err: Hash) => {
            console.error(`Error loading feedback keys in use: ${err.title} - ${err.detail}`, err);
          });
        }

        return Promise.reject(parseSingleElementError({ status: res.status, errors: body.errors }));
      }

      if (body && body.data) return Promise.resolve(body.data as { keys: string[] });

      throw "No data returned";
    },
  },
);

export interface TreeItem {
  id: string;
  parent: string | null;
  type: string;
  label: string;
  color: string;
  text_color?: string;
  children: TreeItem[];
}

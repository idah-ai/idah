import { createBackendDataSource } from "@/data/BackendDataSource";
import { field, Record, RecordFactory, type } from "@/data/model/Record";
import { Transformers } from "@/data/model/transformers";

import type { LogAction } from "@/data/model/audit/logs/constants";

@type("audit:logs")
export class LogRecord extends Record {
  @field() public readonly actor_account_id!: number;
  @field() public readonly actor_account_email!: string | null;
  @field() public readonly actor_account_role_name!: string | null;

  @field() public readonly action!: LogAction;

  @field() public readonly resource_service!: string;
  @field() public readonly resource_type!: string;
  @field() public readonly resource_id!: string;

  @field() public readonly organization_id!: number | null;
  @field() public readonly project_id!: string | null;
  @field() public readonly dataset_id!: string | null;
  @field() public readonly entry_id!: string | null;

  @field({ transformer: Transformers.Time }) public readonly event_timestamp!: Date;

  @field() public readonly metadata!: {
    update_count?: number;
    last_event_at?: string;
    /** Label config version events: the version number and, for a template-owned version, the template. */
    version?: number;
    template_id?: number;
    template_name?: string;
    /** Label config version `applied` events: the dataset's previous version and how the pointer moved. */
    previous_version_id?: string;
    previous_version?: number;
    via?: string;
  } | null;

  @field({ transformer: Transformers.Time }) public readonly created_at!: Date;
}

RecordFactory.registerTypes(LogRecord);

const logBasePath: string = `/api/v1/audit/logs`;

export const logsBackendDataSource = createBackendDataSource(LogRecord, logBasePath);

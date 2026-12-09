import { createBackendDataSource } from "@/data/BackendDataSource";
import { field, Record, RecordFactory, type } from "@/data/model/Record";
import { Transformers } from "@/data/model/transformers";

import type { ListOptions } from "@/data/DataSource";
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

  @field() public readonly update_count!: number | null;

  @field({ transformer: Transformers.Time }) public readonly created_at!: Date;
}

RecordFactory.registerTypes(LogRecord);

const logBasePath: string = `/api/v1/audit/logs`;

export const retiredAuditFilters = ["resource_type__in", "resource_id__match"] as const;

const logsSource = createBackendDataSource(LogRecord, logBasePath);

export const logsBackendDataSource = {
  ...logsSource,
  list(options: ListOptions = {}) {
    // The repository uses the last sort term, so a saved table fallback can mask Timestamp.
    const timestampSort = options.sort?.find((key) => key === "event_timestamp" || key === "-event_timestamp");
    const filters = { ...options.filters };
    for (const key of retiredAuditFilters) delete filters[key];
    return logsSource.list({ ...options, filters, sort: timestampSort ? [timestampSort] : options.sort });
  },
};

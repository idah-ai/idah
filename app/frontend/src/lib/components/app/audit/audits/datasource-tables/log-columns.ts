import LogActionCell from "@/components/app/audit/audits/datasource-tables/_LogActionCell.svelte";
import LogActorAccountCell from "@/components/app/audit/audits/datasource-tables/_LogActorAccountCell.svelte";
import LogResourceIdCell from "@/components/app/audit/audits/datasource-tables/_LogResourceIdCell.svelte";
import LogTimestampCell from "@/components/app/audit/audits/datasource-tables/_LogTimestampCell.svelte";

import { LogRecord } from "@/data/model/audit/logs/record";

import type { ColumnsSettings } from "@/components/app/datasource-table/types";

export const logColumns: ColumnsSettings<LogRecord> = {
  event_timestamp: {
    label: "Timestamp",
    dataType: "datetime",
    clickable: false,
    sortable: true,
    filterable: false,
    visible: true,
    hidable: false,
    cellComponent: LogTimestampCell,
  },
  actor_account_id: {
    label: "Account",
    dataType: "number",
    clickable: false,
    sortable: false,
    filterable: false,
    visible: true,
    hidable: false,
    cellComponent: LogActorAccountCell,
  },
  action: {
    label: "Action",
    dataType: "enum",
    clickable: false,
    sortable: false,
    filterable: false,
    visible: true,
    hidable: false,
    cellComponent: LogActionCell,
  },
  resource_type: {
    label: "Resource Type",
    dataType: "enum",
    clickable: false,
    sortable: false,
    filterable: false,
    visible: true,
    hidable: false,
  },
  resource_id: {
    label: "Resource Details",
    dataType: "string",
    clickable: false,
    sortable: false,
    filterable: false,
    visible: true,
    hidable: false,
    cellComponent: LogResourceIdCell,
  },
};

import LogActionCell from "@/components/app/audit/audits/datasource-tables/logActionCell.svelte";
import LogActorAccountCell from "@/components/app/audit/audits/datasource-tables/logActorAccountCell.svelte";
import LogResourceIdCell from "@/components/app/audit/audits/datasource-tables/logResourceIdCell.svelte";
import LogTimestampCell from "@/components/app/audit/audits/datasource-tables/logTimestampCell.svelte";

import { LogRecord } from "@/data/model/audit/logs/record";

import { logActions, logResourceTypes } from "@/data/model/audit/logs/constants";

import type { ColumnsSettings } from "@/components/app/datasource-table/types";

export const logColumns: ColumnsSettings<LogRecord> = {
  event_timestamp: {
    label: "Timestamp",
    dataType: "datetime",
    clickable: false,
    sortable: true,
    sortToggle: true,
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
    filterable: true,
    filterOptions: {
      filterKey: "action",
      filterBy: "multiple-select",
      filterOperation: "in",
      choices: logActions,
    },
    visible: true,
    hidable: false,
    cellComponent: LogActionCell,
  },
  resource_type: {
    label: "Resource Type",
    dataType: "enum",
    clickable: false,
    sortable: false,
    filterable: true,
    filterOptions: {
      filterKey: "resource_type",
      filterBy: "multiple-select",
      filterOperation: "in",
      choices: logResourceTypes,
    },
    visible: true,
    hidable: false,
  },
  resource_id: {
    label: "Resource Details",
    dataType: "string",
    clickable: false,
    sortable: false,
    filterable: true,
    filterOptions: {
      filterKey: "resource_id",
      filterBy: "string",
      filterOperation: "match",
    },
    visible: true,
    hidable: false,
    cellComponent: LogResourceIdCell,
  },
};

import { writable, type Writable } from "svelte/store";

import type { Record } from "@/data/model/Record";

import type { TableData, TablePreferences, TableState } from "@/components/app/datasource-table/types";

const DATA_TABLE_PREFIX: string = "settings:data-tables";
const defaultTablePreferences: TablePreferences = {
  selectedRows: [],
  filters: {},
  pagination: {
    page: 1,
    itemsPerPage: 10,
  },
  sort: ["-id"],
};

export function getTablePreferences(dataTableId: string, defaultItemsPerPage = 10): Writable<TablePreferences> {
  const sessionStorageKey: string = `${DATA_TABLE_PREFIX}:${dataTableId}`;
  const sessionStorageTablePreferences = sessionStorage.getItem(sessionStorageKey);

  let tablePreferences: Writable<TablePreferences>;

  if (sessionStorageTablePreferences) {
    try {
      tablePreferences = writable<TablePreferences>(JSON.parse(sessionStorageTablePreferences));
    } catch (error) {
      tablePreferences = writable<TablePreferences>(defaultTablePreferences);
      throw error;
    }
  } else {
    tablePreferences = writable<TablePreferences>({
      ...defaultTablePreferences,
      pagination: { ...defaultTablePreferences.pagination, itemsPerPage: defaultItemsPerPage },
    });
  }

  tablePreferences.subscribe((value) => {
    sessionStorage.setItem(sessionStorageKey, JSON.stringify(value));
  });

  return tablePreferences;
}

export function getTableState<T extends Record>(dataTableId: string, defaultItemsPerPage?: number): TableState<T> {
  const tableData = writable<TableData<T>>({
    status: "loading",
    response: { data: [], meta: {} },
  });

  const tablePreferences = getTablePreferences(dataTableId, defaultItemsPerPage);

  return {
    tableData,
    tablePreferences,
  };
}

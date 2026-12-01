<script lang="ts" generics="T extends Record">
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { ArrowDownIcon, ArrowUpIcon } from "@lucide/svelte";
  import { onDestroy, onMount, setContext, untrack } from "svelte";

  import DataTableBody from "@/components/app/datasource-table/datasource-table-body.svelte";
  import DataTableContent from "@/components/app/datasource-table/datasource-table-content.svelte";
  import DataTableError from "@/components/app/datasource-table/datasource-table-error.svelte";
  import DataTableHeadLabel from "@/components/app/datasource-table/datasource-table-head-label.svelte";
  import DataTableHeadOptions from "@/components/app/datasource-table/datasource-table-head-options.svelte";
  import DataTableHeader from "@/components/app/datasource-table/datasource-table-header.svelte";
  import DataTableLoading from "@/components/app/datasource-table/datasource-table-loading.svelte";
  import DataTablePaginator from "@/components/app/datasource-table/datasource-table-paginator.svelte";
  import DataTableToggleColumns from "@/components/app/datasource-table/datasource-table-toggle-columns.svelte";
  import DataTableToolbarActions from "@/components/app/datasource-table/datasource-table-toolbar-actions.svelte";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import TableHead from "@/components/ui/table/table-head.svelte";
  import TableHeader from "@/components/ui/table/table-header.svelte";
  import TableRow from "@/components/ui/table/table-row.svelte";
  import Table from "@/components/ui/table/table.svelte";
  import Text from "@/components/ui/text/Text.svelte";

  import { getTableState } from "@/components/app/datasource-table/datasource-table.stores.svelte";
  import { Record } from "@/data/model/Record";
  import { cn } from "@/utils";
  import { convertSearchParamsToHash } from "@/utils/uri";

  import type {
    DataTableBaseProps,
    FilterDataSourceParams,
    SortDataSourceParams,
    TableData,
    TablePreferences,
  } from "@/components/app/datasource-table/types";

  import type { ListOptions } from "@/data/DataSource";

  // Props
  let {
    id,
    name: dataTableName,
    title,
    dataSource,
    listOptions,
    columns: _columns,
    selectable = false,
    hidePagination,
    showResultRange,
    disabledActiveStateFilterSortKeys,
    onRowsSelected,
    onLoadSetContexts = async () => ({}),
    actions,
    addNewRecordButton,
    emptyState,
    filteredState,
  }: DataTableBaseProps<T> = $props();

  // Contexts: table configuration, fixed for the lifetime of this table instance.
  untrack(() => {
    setContext("dataTableName", dataTableName);
    setContext("clearFilters", clearFilters);
    setContext("addNewRecordButton", addNewRecordButton);
    setContext("emptyState", emptyState);
    setContext("filteredState", filteredState);
    setContext("disabledActiveStateFilterSortKeys", disabledActiveStateFilterSortKeys);
  });

  // Variables
  const tableState = untrack(() => getTableState<T>(id, listOptions?.pagination?.itemsPerPage));
  let tableData: TableData<T> = $state({
    status: "loading",
    error: null,
    response: { data: [], meta: {} },
    contexts: {},
  });
  let tablePreferences: TablePreferences = $state({
    selectedRows: [],
    filters: {},
    pagination: {
      page: 1,
      itemsPerPage: 10,
    },
    sort: [],
  });

  // Local copy so column visibility can be toggled.
  let columns = $state(untrack(() => _columns));
  let visibleColumns = $derived(Object.entries(columns).filter(([, column]) => column.visible));
  let columnSpan = $derived(Math.max(1, visibleColumns.length + (selectable ? 1 : 0)));
  let selectedRecords = $state<T[]>([]);
  let selectAll: boolean = $derived(selectedRecords.length === tableData.response.data.length);
  let haveSomeHidableColumns: boolean = $derived(Object.values(columns).some((column) => column.hidable));
  let isFiltering: boolean = $derived(Object.keys(tablePreferences.filters).length > 0);

  let currentPage: number = $state(1);
  let itemsPerPage: number = $state(10);
  let fetchGeneration = 0;

  // Lifecycle
  onMount(() => {
    fetchData();
  });

  onDestroy(() => {
    fetchGeneration++;
  });

  onDestroy(
    tableState.tableData.subscribe((data) => {
      tableData = data;
    }),
  );

  onDestroy(
    tableState.tablePreferences.subscribe((prefs) => {
      tablePreferences = prefs;
    }),
  );

  // Functions
  async function fetchData() {
    const generation = ++fetchGeneration;
    /** Set TableData status to 'loading' */
    tableState.tableData.update((state) => ({ ...state, status: "loading" }));

    try {
      let listOpts: ListOptions = { ...listOptions };

      const urlSearchParamsFilters = convertSearchParamsToHash(page.url.searchParams);

      const mergedFilters = { ...listOptions?.filters, ...tablePreferences.filters, ...urlSearchParamsFilters };

      /** Keep configured sort priority while allowing a selected direction to override the default. */
      const mergedSort = [
        ...new Map(
          [...(listOptions?.sort ?? []), ...tablePreferences.sort].map((key) => [key.replace(/^-/, ""), key]),
        ).values(),
      ];

      /** Merged pagination from tablePreferences and listOptions */
      const mergedPagination = { ...listOptions?.pagination, ...tablePreferences.pagination };

      /** Remove `undefined` value from mergedFilters */
      listOpts.filters = Object.fromEntries(Object.entries(mergedFilters).filter(([_, value]) => value !== undefined));
      listOpts.pagination = mergedPagination;
      listOpts.sort = mergedSort.length > 0 ? mergedSort : ["-id"];
      listOpts.count = true;

      const response = await dataSource.list(listOpts);
      if (generation !== fetchGeneration) return;
      const contexts = await onLoadSetContexts(response);
      if (generation !== fetchGeneration) return;

      /** Update TableData */
      tableState.tableData.update((state) => ({
        ...state,
        status: "loaded",
        response: response,
        contexts: contexts,
      }));

      /**
       * Update TablePreferences
       * NOTE: `filters` is intentionally left untouched here (not set to `mergedFilters`).
       * URL-provided filters (`urlSearchParamsFilters`) are applied to this fetch's request
       * only; persisting them to `tablePreferences` would write them to sessionStorage
       * (see `getTablePreferences`) with no UI control to ever clear them again for filter
       * keys that have no matching column, permanently "sticking" the table to a deep link.
       */
      tableState.tablePreferences.update((prefs) => ({
        ...prefs,
        filters: {
          ...listOptions?.filters,
          ...tablePreferences.filters,
        },
        pagination: { ...prefs.pagination, ...mergedPagination },
        sort: mergedSort,
      }));
    } catch (error) {
      if (generation !== fetchGeneration) return;
      /** Set TableData status to 'error'*/
      tableState.tableData.update((state) => ({ ...state, status: "error", error: error }));
      throw error;
    }
  }

  function resetToFirstPage(): void {
    currentPage = 1;
  }

  function clearFilters(): Promise<void> {
    const urlFilters = convertSearchParamsToHash(page.url.searchParams);
    const filterKeys = Object.keys({ ...tablePreferences.filters, ...urlFilters });

    if (selectedRecords.length) toggleSelectAll(false);

    return filterDataSource({ filters: Object.fromEntries(filterKeys.map((key) => [key, undefined])) });
  }

  async function filterDataSource(params: FilterDataSourceParams): Promise<void> {
    const { filters } = params;
    const url = new URL(page.url);
    const urlSearchParamsFilters = convertSearchParamsToHash(url.searchParams);

    resetToFirstPage();
    tableState.tablePreferences.update((prefs) => {
      const updatedFilters = { ...prefs.filters };

      for (const [key, value] of Object.entries(filters)) {
        /** Manage filters in URL */
        if (key in urlSearchParamsFilters) {
          /** Remove filters[key] from URL */
          url.searchParams.delete(`filters[${key}]`);
        }

        if (value === undefined) {
          delete updatedFilters[key];
        } else {
          updatedFilters[key] = value;

          /** Manage filters in URL */
          // switch (true) {
          //   case Array.isArray(value): {
          //     const values = value;
          //     values.forEach((val) => {
          //       const isAlreadyAdded = updatedFilters[key] === val;
          //       if (isAlreadyAdded) {
          //         url.searchParams.delete(`filters[${key}]`);
          //       } else {
          //         url.searchParams.append(`filters[${key}]`, val);
          //       }
          //     });
          //     break;
          //   }
          //   case value === "": {
          //     url.searchParams.delete(`filters[${key}]`);
          //     break;
          //   }
          //   case value === true: {
          //     url.searchParams.set(`filters[${key}]`, "true");
          //     break;
          //   }
          //   case value === false: {
          //     url.searchParams.set(`filters[${key}]`, "false");
          //     break;
          //   }
          //   default: {
          //     url.searchParams.set(`filters[${key}]`, value);
          //     break;
          //   }
          // }
        }
      }

      return {
        ...prefs,
        filters: updatedFilters,
        pagination: { ...prefs.pagination, page: currentPage },
      };
    });

    /**
     * Update URL
     * NOTE: The goto function will trigger a page reload,
     * which will loss user behavior like input focusing while filtering.
     * When we want to implement a set & append searchParams,
     * please beaware of this.
     */
    /* eslint-disable svelte/no-navigation-without-resolve */
    replaceState(url.href, {});
    /* eslint-enable svelte/no-navigation-without-resolve */

    await fetchData();
  }

  async function sortDataSource(params: SortDataSourceParams): Promise<void> {
    const { columnKey, sortDirection } = params;
    const sortPrefix: string = sortDirection === "desc" ? "-" : "";
    const sortKey: string = `${sortPrefix}${columnKey}`;

    /** Update TablePreferences */
    tableState.tablePreferences.update((prefs) => {
      if (sortDirection === "none") {
        /** Remove all sortKey from TablePreferences */
        return {
          ...prefs,
          sort: prefs.sort.filter((currentSorting) => currentSorting.replace(/^-/, "") !== columnKey),
        };
      } else {
        /** Add or update sortKey to TablePreferences */
        if (prefs.sort.some((currentSorting) => currentSorting.replace(/^-/, "") === columnKey)) {
          // If the column is already sorted, replace it with the new sortKey
          return {
            ...prefs,
            sort: prefs.sort.map((currentSorting) =>
              currentSorting.replace(/^-/, "") === columnKey ? sortKey : currentSorting,
            ),
          };
        } else {
          // If the column is not sorted yet, add the new sortKey
          return {
            ...prefs,
            sort: [...prefs.sort, sortKey],
          };
        }
      }
    });

    await fetchData();
  }

  async function changePage(changeToPage: number): Promise<void> {
    currentPage = changeToPage;

    tableState.tablePreferences.update((prefs) => ({
      ...prefs,
      pagination: { ...prefs.pagination, page: changeToPage },
    }));

    await fetchData();
  }

  async function setItemsPerPage(selectedItemsPerPage: number): Promise<void> {
    itemsPerPage = selectedItemsPerPage;

    /** Reset to first page when filters are applied */
    resetToFirstPage();

    tableState.tablePreferences.update((prefs) => ({
      ...prefs,
      pagination: { ...prefs.pagination, page: currentPage, itemsPerPage: selectedItemsPerPage },
    }));

    await fetchData();
  }

  function hideColumn(columnToHide: string): void {
    columns[columnToHide].visible = false;
  }

  function toggleSelectAll(checked: boolean): void {
    selectedRecords = checked ? [...tableData.response.data] : [];
    onRowsSelected?.(selectedRecords);
  }

  function toggleRow(record: T): void {
    if (selectedRecords.find((r) => r.id === record.id)) {
      selectedRecords = selectedRecords.filter((r) => r.id !== record.id);
    } else {
      selectedRecords = [...selectedRecords, record];
    }

    onRowsSelected?.(selectedRecords);
  }
</script>

<div id="datasource-table-container" class="flex flex-1 flex-col gap-2">
  <DataTableHeader>
    <!-- DATA TABLE::TITLE -->
    {#if title}
      <Text size="h3" weight="semibold">{title}</Text>
    {/if}

    <!-- DATA TABLE::ACTIONS -->
    <DataTableToolbarActions>
      {#if haveSomeHidableColumns}
        <DataTableToggleColumns {columns} />
      {/if}

      {@render actions?.({
        tablePreferences,
        onFilter: filterDataSource,
        resultCount: tableData.status === "loaded" ? tableData.response.meta?.count : undefined,
        resultCountIsMinimum: tableData.response.meta?.more === true,
      })}
    </DataTableToolbarActions>
  </DataTableHeader>

  <!-- DATA TABLE::TABLE -->
  <DataTableContent>
    <Table>
      <!-- DATA TABLE::TABLE::HEADER -->
      <TableHeader>
        <TableRow>
          {#if selectable}
            <TableHead class="bg-primary/10 w-16 rounded-tl-md px-6">
              <Checkbox checked={selectAll} onCheckedChange={toggleSelectAll} />
            </TableHead>
          {/if}

          {#each visibleColumns as [columnKey, columnSetting] (columnKey)}
            {@const { label, align, filterable, sortable, sortToggle } = columnSetting}
            {@const directSort = sortable && sortToggle && !filterable}
            {@const descending =
              tablePreferences.sort.includes(`-${columnKey}`) ||
              (!tablePreferences.sort.includes(columnKey) && listOptions?.sort?.includes(`-${columnKey}`))}
            <TableHead
              aria-sort={directSort ? (descending ? "descending" : "ascending") : undefined}
              class={cn(
                "bg-primary/10  last:rounded-tr-md",
                align ? `text-${align}` : "text-left",
                selectable ? "" : "first:rounded-tl-md",
              )}
            >
              {#if directSort}
                <Button
                  variant="ghost"
                  size="sm"
                  onclick={() => sortDataSource({ columnKey, sortDirection: descending ? "asc" : "desc" })}
                >
                  {label}
                  {#if descending}<ArrowDownIcon />{:else}<ArrowUpIcon />{/if}
                </Button>
              {:else if !filterable && !sortable}
                <DataTableHeadLabel class="px-4">{label}</DataTableHeadLabel>
              {:else}
                <DataTableHeadOptions
                  {tableData}
                  {columnKey}
                  {columnSetting}
                  {tablePreferences}
                  onFilter={filterDataSource}
                  onSort={sortDataSource}
                  onHide={hideColumn}
                />
              {/if}
            </TableHead>
          {/each}
        </TableRow>
      </TableHeader>

      {#if tableData.status === "loading"}
        <DataTableLoading {columnSpan} />
      {:else if tableData.status === "loaded"}
        <DataTableBody
          {tableData}
          {visibleColumns}
          {columnSpan}
          {isFiltering}
          {selectable}
          {selectedRecords}
          onToggleRow={toggleRow}
        />
      {:else}
        <DataTableError {columnSpan} />
      {/if}
    </Table>
  </DataTableContent>

  <!-- DATA TABLE::PAGINATION -->
  {#if !hidePagination}
    <DataTablePaginator
      page={tablePreferences.pagination.page || currentPage}
      itemsPerPage={tablePreferences.pagination.itemsPerPage || itemsPerPage}
      count={tableData.response.meta?.count ?? 0}
      hasMore={tableData.response.meta?.more || false}
      visibleRowCount={showResultRange && tableData.status === "loaded" ? tableData.response.data.length : undefined}
      onPageChange={changePage}
      onItemsPerPageSelect={setItemsPerPage}
    />
  {/if}
</div>

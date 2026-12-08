<script lang="ts">
  import { page } from "$app/state";
  import { ArrowDownAZIcon, ArrowDownZAIcon } from "@lucide/svelte";
  import SortSection from "@/components/app/dropdown-menus/sort-section.svelte";
  import { isValid, parseISO } from "date-fns";
  import { onDestroy } from "svelte";

  import AccountAvatar from "@/components/app/iam/accounts/avatars/account-avatar.svelte";
  import { Button } from "@/components/ui/button";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import DateTimeRangePicker from "@/components/app/forms/fields/picker/DateTimeRangePicker.svelte";
  import { convertSearchParamsToHash } from "@/utils/uri";
  import PageHeader from "@/components/app/page/page-header.svelte";

  import AuditHierarchyFilter from "@/components/app/audit/audits/auditHierarchyFilter.svelte";
  import AuditEventFilter from "@/components/app/audit/audits/auditEventFilter.svelte";
  import { annotationIdPattern } from "@/data/model/audit/logs/constants";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { AnnotationRecord, annotationsBackendDataSource } from "@/data/model/dataset/annotations/record";
  import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
  import { ProjectRecord, projectsBackendDataSource } from "@/data/model/dataset/projects/project-record";
  import { AccountRecord, accountsBackendDataSource } from "@/data/model/iam/accounts/record";

  import type { Record } from "@/data/model/Record";
  import type { DataListSource } from "@/data/DataSource";
  import type { FilterDataSourceParams, TablePreferences } from "@/components/app/datasource-table/types";

  // Types
  type FilterKey = "time" | "project" | "dataset" | "entry" | "annotation" | "account" | "event";

  // Props
  let {
    tablePreferences,
    onFilter,
  }: {
    tablePreferences?: TablePreferences;
    onFilter: (params: FilterDataSourceParams) => Promise<void>;
  } = $props();

  // Variables
  const urlFilters = $derived(convertSearchParamsToHash(page.url.searchParams));

  let activeFilter = $state<FilterKey>();
  let hierarchyBusy = $state(false);
  let hierarchyError = $state("");
  let destroyed = false;

  const filters = $derived({ ...tablePreferences?.filters, ...urlFilters });
  const parsedStart = $derived(parseISO(String(filters.event_timestamp__gte ?? "")));
  const parsedEnd = $derived(parseISO(String(filters.event_timestamp__lte ?? "")));
  const start = $derived(isValid(parsedStart) ? parsedStart : undefined);
  const end = $derived(isValid(parsedEnd) ? parsedEnd : undefined);
  const rawAccounts = $derived(filters.actor_account_id__in ?? filters.actor_account_id__eq);
  const accountIds = $derived(
    (Array.isArray(rawAccounts) ? rawAccounts : rawAccounts ? [rawAccounts] : [])
      .map(Number)
      .filter(Number.isSafeInteger),
  );
  const noProject = $derived(filters.project_id__null === true || filters.project_id__null === "true");
  const projectIds = $derived(filterIds(filters.project_id__in));
  const datasetIds = $derived(filterIds(filters.dataset_id));
  const entryIds = $derived(filterIds(filters.entry_id));
  const annotationIds = $derived(filterIds(filters.annotation_id__eq));
  const eventActions = $derived([...new Set(filterIds(filters.action__in))]);
  const datasetScope = $derived(hierarchyFilters(projectIds));
  const entryScope = $derived(hierarchyFilters(projectIds, datasetIds));
  const annotationScope = $derived(hierarchyFilters(projectIds, datasetIds, entryIds));
  const depth = $derived(
    annotationIds.length ? 4 : entryIds.length ? 3 : datasetIds.length ? 2 : projectIds.length && !noProject ? 1 : 0,
  );
  const clearKeys = $derived(Object.keys(filters).filter((key) => key !== "actor_account_role_name__nin"));

  onDestroy(() => {
    destroyed = true;
  });

  // Functions
  function setFilterOpen(key: FilterKey, open: boolean) {
    if (open) activeFilter = key;
    else if (activeFilter === key) activeFilter = undefined;
  }

  function restoreFilterFocus(key: FilterKey, event: Event) {
    if (activeFilter && activeFilter !== key) event.preventDefault();
  }

  function handleFilterOutside(event: Event) {
    if (event.target instanceof Element && event.target.closest("[data-audit-filter-trigger]")) event.preventDefault();
  }

  function filterIds(value: unknown): string[] {
    return (Array.isArray(value) ? value : value ? [value] : []).map(String);
  }

  function hierarchyFilters(projects: string[], datasets: string[] = [], entries: string[] = []) {
    return {
      ...(projects.length ? { project_id: projects } : {}),
      ...(datasets.length ? { dataset_id: datasets } : {}),
      ...(entries.length ? { entry_id: entries } : {}),
    };
  }

  async function retainInScope(
    source: DataListSource<Record>,
    resourceType: string,
    selected: string[],
    scope: ReturnType<typeof hierarchyFilters>,
  ): Promise<string[]> {
    if (!selected.length || !Object.keys(scope).length) return selected;

    const matching = await source.list({
      filters: { ...scope, id: selected },
      fields: { [resourceType]: ["id"] },
      pagination: { page: 1, itemsPerPage: 100 },
      sort: ["id"],
      all: true,
      noCache: true,
    });
    const ids = new Set(matching.data.map(({ id }) => id));
    return selected.filter((id) => ids.has(id));
  }

  async function changeHierarchy(
    level: "project_id" | "dataset_id" | "entry_id",
    ids: string[],
    includeNoProject = noProject,
  ) {
    if (hierarchyBusy) return;
    hierarchyBusy = true;
    hierarchyError = "";
    const before = filters;
    const beforeUrl = page.url.search;
    const hadFilters = clearKeys.length > 0;
    try {
      const projects = level === "project_id" ? ids : projectIds;
      let datasets = level === "dataset_id" ? ids : filterIds(before.dataset_id);
      let entries = level === "entry_id" ? ids : filterIds(before.entry_id);

      if (level === "project_id") {
        datasets = await retainInScope(
          datasetsBackendDataSource,
          DatasetRecord.type,
          datasets,
          hierarchyFilters(projects),
        );
      }
      if (level !== "entry_id") {
        entries = await retainInScope(
          entriesBackendDataSource,
          EntryRecord.type,
          entries,
          hierarchyFilters(projects, datasets),
        );
      }
      const annotations = await retainInScope(
        annotationsBackendDataSource,
        AnnotationRecord.type,
        filterIds(before.annotation_id__eq),
        hierarchyFilters(projects, datasets, entries),
      );

      if (destroyed) return;

      const current = filters;
      if (
        page.url.search !== beforeUrl ||
        (hadFilters && !clearKeys.length) ||
        current.project_id__null !== before.project_id__null ||
        ["project_id__in", "dataset_id", "entry_id", "annotation_id__eq"].some(
          (key) => JSON.stringify(filterIds(current[key])) !== JSON.stringify(filterIds(before[key])),
        )
      )
        return;

      await onFilter({
        filters: {
          project_id: undefined,
          project_id__in: projects.length ? projects : undefined,
          project_id__null: includeNoProject ? true : undefined,
          dataset_id: datasets.length ? datasets : undefined,
          entry_id: entries.length ? entries : undefined,
          annotation_id__eq: annotations.length ? annotations : undefined,
        },
      });
    } catch {
      hierarchyError = "Could not update the hierarchy filters. Try again.";
    } finally {
      hierarchyBusy = false;
    }
  }

  function timeFilters(start?: Date, end?: Date) {
    return {
      event_timestamp__gte: start?.toISOString(),
      event_timestamp__lte: end?.toISOString(),
    };
  }

  function accountFilters(ids: number[]) {
    return {
      actor_account_id__in: ids.length ? ids : undefined,
      actor_account_id__eq: undefined,
    };
  }
</script>

<div class="audit-log-controls flex min-w-0 flex-col gap-2">
  <PageHeader title="Audit Logs"></PageHeader>

  <div role="toolbar" aria-label="Audit log filters" class="flex flex-wrap items-center gap-2">
    <DateTimeRangePicker
      bind:open={() => activeFilter === "time", (open) => setFilterOpen("time", open)}
      onCloseAutoFocus={(event) => restoreFilterFocus("time", event)}
      onInteractOutside={handleFilterOutside}
      {start}
      {end}
      onApply={(from, to) => onFilter({ filters: timeFilters(from, to) })}
      onClear={() => {
        if (filters.event_timestamp__gte !== undefined || filters.event_timestamp__lte !== undefined) {
          return onFilter({ filters: timeFilters() });
        }
      }}
    ></DateTimeRangePicker>

    <AuditHierarchyFilter
      label="Project"
      bind:open={() => activeFilter === "project", (open) => setFilterOpen("project", open)}
      onCloseAutoFocus={(event) => restoreFilterFocus("project", event)}
      onInteractOutside={handleFilterOutside}
      dataSource={projectsBackendDataSource}
      displayKey="name"
      listOptions={{ sort: ["name"], fields: { [ProjectRecord.type]: ["name"] } }}
      values={projectIds}
      busy={hierarchyBusy}
      extraSelection={noProject ? "No project" : undefined}
      onChange={(ids) => changeHierarchy("project_id", ids)}
      onClear={() => changeHierarchy("project_id", [], false)}
    >
      {#snippet extra()}
        <div class="flex items-center gap-2 px-2 py-1.5">
          <Checkbox
            id="audit-no-project"
            class="mr-2 rounded-sm shadow-none"
            checked={noProject}
            disabled={hierarchyBusy}
            onCheckedChange={(checked) =>
              onFilter({ filters: { project_id__null: checked === true ? true : undefined } })}
          />
          <label for="audit-no-project" class="text-sm">No project</label>
        </div>
      {/snippet}
    </AuditHierarchyFilter>

    {#key JSON.stringify(datasetScope)}
      <AuditHierarchyFilter
        label="Dataset"
        bind:open={() => activeFilter === "dataset", (open) => setFilterOpen("dataset", open)}
        onCloseAutoFocus={(event) => restoreFilterFocus("dataset", event)}
        onInteractOutside={handleFilterOutside}
        dataSource={datasetsBackendDataSource}
        displayKey="name"
        listOptions={{
          filters: datasetScope,
          sort: ["name"],
          fields: { [DatasetRecord.type]: ["name"] },
        }}
        values={datasetIds}
        busy={hierarchyBusy}
        onChange={(ids) => changeHierarchy("dataset_id", ids)}
      />
    {/key}

    {#key JSON.stringify(entryScope)}
      <AuditHierarchyFilter
        label="Entry"
        bind:open={() => activeFilter === "entry", (open) => setFilterOpen("entry", open)}
        onCloseAutoFocus={(event) => restoreFilterFocus("entry", event)}
        onInteractOutside={handleFilterOutside}
        searchPlaceholder="Search entries"
        dataSource={entriesBackendDataSource}
        displayKey="name"
        listOptions={{ filters: entryScope, sort: ["name"], fields: { [EntryRecord.type]: ["name"] } }}
        values={entryIds}
        busy={hierarchyBusy}
        onChange={(ids) => changeHierarchy("entry_id", ids)}
      />
    {/key}

    {#key JSON.stringify(annotationScope)}
      <AuditHierarchyFilter
        label="Annotation ID"
        bind:open={() => activeFilter === "annotation", (open) => setFilterOpen("annotation", open)}
        onCloseAutoFocus={(event) => restoreFilterFocus("annotation", event)}
        onInteractOutside={handleFilterOutside}
        dataSource={annotationsBackendDataSource}
        displayKey="id"
        listOptions={{ filters: annotationScope, sort: ["id"], fields: { [AnnotationRecord.type]: ["id"] } }}
        values={annotationIds}
        busy={hierarchyBusy}
        searchKey="id"
        searchPlaceholder="Enter an exact annotation ID"
        searchValidator={(value) => annotationIdPattern.test(value)}
        onChange={(ids) => onFilter({ filters: { annotation_id__eq: ids.length ? ids : undefined } })}
      />
    {/key}

    <AuditHierarchyFilter
      label="Account"
      bind:open={() => activeFilter === "account", (open) => setFilterOpen("account", open)}
      onCloseAutoFocus={(event) => restoreFilterFocus("account", event)}
      onInteractOutside={handleFilterOutside}
      dataSource={accountsBackendDataSource}
      displayKey="name"
      values={accountIds.map(String)}
      searchKey="email__match"
      searchPlaceholder="Search by email"
      listOptions={{ filters: { role_name__nin: ["system"] }, sort: ["name"] }}
      onChange={(ids) => onFilter({ filters: accountFilters(ids.map(Number)) })}
    >
      {#snippet option(choice)}
        {#if choice.data instanceof AccountRecord}
          <AccountAvatar name={choice.data.name} email={choice.data.email} showName showEmail size="sm" />
        {/if}
      {/snippet}
    </AuditHierarchyFilter>

    <AuditEventFilter
      bind:open={() => activeFilter === "event", (open) => setFilterOpen("event", open)}
      onCloseAutoFocus={(event) => restoreFilterFocus("event", event)}
      onInteractOutside={handleFilterOutside}
      selected={eventActions}
      {depth}
      onChange={(actions) => onFilter({ filters: { action__in: actions.length ? actions : undefined } })}
    />

    <Button
      variant="link"
      size="sm"
      disabled={hierarchyBusy || !clearKeys.length}
      onclick={async () => {
        hierarchyError = "";
        await onFilter({
          filters: Object.fromEntries(clearKeys.map((key) => [key, undefined])),
        });
      }}>Clear all</Button
    >
  </div>
  {#if hierarchyError}
    <p class="text-destructive text-xs" role="alert">{hierarchyError}</p>
  {/if}
</div>

<style>
  :global(#datasource-table-toolbar-actions):has(> .audit-log-controls) {
    margin-inline-start: 0;
    min-width: 0;
  }
  .audit-log-controls
    :global(
      button[data-slot="popover-trigger"]:not(:disabled):not([aria-disabled="true"]):is(
          :hover,
          [data-state="open"]
        )[data-audit-filter-trigger]
    ),
  .audit-log-controls
    :global(
      button[data-slot="popover-trigger"]:not(:disabled):not([aria-disabled="true"]):is(:hover, [data-state="open"])
        > [data-audit-filter-trigger]
    ) {
    background-color: var(--primary);
    color: var(--primary-foreground);
  }

  .audit-log-controls :global(button[data-slot="popover-trigger"]:has(> [data-audit-filter-trigger]):focus-visible) {
    outline: none;
  }

  .audit-log-controls :global(button[data-slot="popover-trigger"]:focus-visible > [data-audit-filter-trigger]) {
    border-color: var(--ring);
    box-shadow: 0 0 0 3px color-mix(in oklab, var(--ring) 50%, transparent);
  }
</style>

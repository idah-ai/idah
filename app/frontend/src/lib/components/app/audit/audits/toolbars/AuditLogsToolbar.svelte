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
  import type {
    FilterDataSourceParams,
    SortDataSourceParams,
    TablePreferences,
  } from "@/components/app/datasource-table/types";

  // Props
  let {
    tablePreferences,
    onFilter,
    onSort,
  }: {
    tablePreferences?: TablePreferences;
    onFilter: (params: FilterDataSourceParams) => Promise<void>;
    onSort: (params: SortDataSourceParams) => Promise<void>;
  } = $props();

  // Variables
  const urlFilters = $derived(convertSearchParamsToHash(page.url.searchParams));

  const oldestFirst = $derived(tablePreferences?.sort.includes("event_timestamp") ?? false);

  const noProjectMarker = "__none__";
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
  const rawProjectFilter = $derived(filters.project_id);
  const noProject = $derived(
    typeof rawProjectFilter === "string" &&
      (rawProjectFilter === noProjectMarker || rawProjectFilter.startsWith(`${noProjectMarker},`)),
  );
  const projectIds = $derived(
    (noProject ? String(rawProjectFilter).split(",").slice(1) : filterIds(rawProjectFilter)).filter(
      (id) => id && !id.includes(noProjectMarker),
    ),
  );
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
  function filterIds(value: unknown): string[] {
    return (Array.isArray(value) ? value : value ? [value] : []).map(String);
  }

  function projectFilter(ids: string[], includeNoProject: boolean) {
    if (includeNoProject) return [noProjectMarker, ...ids].join(",");
    return ids.length ? ids : undefined;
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
        JSON.stringify(current.project_id) !== JSON.stringify(before.project_id) ||
        ["dataset_id", "entry_id", "annotation_id__eq"].some(
          (key) => JSON.stringify(filterIds(current[key])) !== JSON.stringify(filterIds(before[key])),
        )
      )
        return;

      await onFilter({
        filters: {
          project_id: projectFilter(projects, includeNoProject),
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
      {start}
      {end}
      onApply={(from, to) => onFilter({ filters: timeFilters(from, to) })}
      onClear={() => {
        if (filters.event_timestamp__gte !== undefined || filters.event_timestamp__lte !== undefined) {
          return onFilter({ filters: timeFilters() });
        }
      }}
    >
      {#snippet trigger({ props })}
        <Button {...props} data-audit-filter-trigger class="font-normal">
          <span>Time range</span>
          {#if oldestFirst}
            <ArrowDownAZIcon />
          {:else}
            <ArrowDownZAIcon />
          {/if}
        </Button>
      {/snippet}

      {#snippet afterFilter(close)}
        <SortSection
          ascending={oldestFirst}
          descending={!oldestFirst}
          clearDisabled={!oldestFirst}
          ascendingLabel="Oldest first"
          descendingLabel="Newest first"
          onSelect={(sortDirection) => {
            const result = onSort({ columnKey: "event_timestamp", sortDirection });
            if (sortDirection === "none") close();
            return result;
          }}
        />
      {/snippet}
    </DateTimeRangePicker>

    <AuditHierarchyFilter
      label="Project"
      dataSource={projectsBackendDataSource}
      displayKey="name"
      listOptions={{ sort: ["name", "id"], fields: { [ProjectRecord.type]: ["name"] } }}
      values={projectIds}
      busy={hierarchyBusy}
      extraSelection={noProject ? "No project" : undefined}
      onChange={(ids) => changeHierarchy("project_id", ids)}
      onClear={() =>
        projectIds.length ? changeHierarchy("project_id", [], false) : onFilter({ filters: { project_id: undefined } })}
    >
      {#snippet extra()}
        <div class="flex items-center gap-2 px-2 py-1.5">
          <Checkbox
            id="audit-no-project"
            class="mr-2 rounded-sm shadow-none"
            checked={noProject}
            disabled={hierarchyBusy}
            onCheckedChange={(checked) => onFilter({ filters: { project_id: projectFilter(projectIds, checked) } })}
          />
          <label for="audit-no-project" class="text-sm">No project</label>
        </div>
      {/snippet}
    </AuditHierarchyFilter>

    {#key JSON.stringify(datasetScope)}
      <AuditHierarchyFilter
        label="Dataset"
        dataSource={datasetsBackendDataSource}
        displayKey="name"
        listOptions={{
          filters: datasetScope,
          sort: ["name", "id"],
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
        searchPlaceholder="Search entries"
        dataSource={entriesBackendDataSource}
        displayKey="name"
        listOptions={{ filters: entryScope, sort: ["name", "id"], fields: { [EntryRecord.type]: ["name"] } }}
        values={entryIds}
        busy={hierarchyBusy}
        onChange={(ids) => changeHierarchy("entry_id", ids)}
      />
    {/key}

    {#key JSON.stringify(annotationScope)}
      <AuditHierarchyFilter
        label="Annotation ID"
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

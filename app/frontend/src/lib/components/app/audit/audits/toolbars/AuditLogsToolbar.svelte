<script lang="ts">
  import { page } from "$app/state";
  import { CheckIcon, ChevronDownIcon } from "@lucide/svelte";
  import { isValid, parseISO } from "date-fns";
  import { onDestroy } from "svelte";

  import AccountAvatar from "@/components/app/iam/accounts/avatars/account-avatar.svelte";
  import MultipleSelectDatasourceField from "@/components/app/forms/fields/select/multiple/multiple-select-datasource-field.svelte";
  import { Button, buttonVariants } from "@/components/ui/button";
  import { CommandItem } from "@/components/ui/command";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import DateTimeRangePicker from "@/components/app/forms/fields/picker/DateTimeRangePicker.svelte";
  import { convertSearchParamsToHash } from "@/utils/uri";
  import PageHeader from "@/components/app/page/page-header.svelte";

  import AuditHierarchyFilter from "@/components/app/audit/audits/auditHierarchyFilter.svelte";
  import AuditEventFilter from "@/components/app/audit/audits/auditEventFilter.svelte";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { AnnotationRecord, annotationsBackendDataSource } from "@/data/model/dataset/annotations/record";
  import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
  import { ProjectRecord, projectsBackendDataSource } from "@/data/model/dataset/projects/project-record";
  import { accountsBackendDataSource } from "@/data/model/iam/accounts/record";

  import type { Record } from "@/data/model/Record";
  import type { DataListSource } from "@/data/DataSource";
  import type { FilterDataSourceParams, TablePreferences } from "@/components/app/datasource-table/types";

  // Props
  let {
    tablePreferences,
    onFilter,
    resultCount,
    resultCountIsMinimum,
  }: {
    tablePreferences?: TablePreferences;
    onFilter: (params: FilterDataSourceParams) => Promise<void>;
    resultCount?: number;
    resultCountIsMinimum?: boolean;
  } = $props();

  // Variables
  const urlFilters = $derived(convertSearchParamsToHash(page.url.searchParams));
  const annotationIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  // These selections are UI previews until the audit endpoint supports their semantics.
  let noProject = $state(false);
  let annotationIds = $state<string[]>([]);
  let previewEvents = $state<string[]>([]);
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
  const projectIds = $derived(filterIds(filters.project_id));
  const datasetIds = $derived(filterIds(filters.dataset_id));
  const entryIds = $derived(filterIds(filters.entry_id));
  const datasetScope = $derived(hierarchyFilters(projectIds));
  const entryScope = $derived(hierarchyFilters(projectIds, datasetIds));
  const annotationScope = $derived(hierarchyFilters(projectIds, datasetIds, entryIds));
  const depth = $derived(
    annotationIds.length ? 4 : entryIds.length ? 3 : datasetIds.length ? 2 : projectIds.length && !noProject ? 1 : 0,
  );
  const hasPreviewSelection = $derived(noProject || annotationIds.length > 0 || previewEvents.length > 0);
  const clearKeys = $derived(Object.keys(filters).filter((key) => key !== "actor_account_role_name__nin"));

  onDestroy(() => {
    destroyed = true;
  });

  // Functions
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

  async function changeHierarchy(level: "project_id" | "dataset_id" | "entry_id", ids: string[]) {
    if (hierarchyBusy) return;
    hierarchyBusy = true;
    hierarchyError = "";
    const before = filters;
    try {
      const projects = level === "project_id" ? ids : filterIds(before.project_id);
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
        annotationIds,
        hierarchyFilters(projects, datasets, entries),
      ).catch(() => undefined);

      if (destroyed) return;

      const current = filters;
      if (
        ["project_id", "dataset_id", "entry_id"].some(
          (key) => JSON.stringify(filterIds(current[key])) !== JSON.stringify(filterIds(before[key])),
        )
      )
        return;

      if (annotations) annotationIds = annotations;
      await onFilter({
        filters: {
          project_id: projects.length ? projects : undefined,
          dataset_id: datasets.length ? datasets : undefined,
          entry_id: entries.length ? entries : undefined,
        },
      });
      if (!annotations && !destroyed) {
        hierarchyError = "Live filters were applied. Annotation preview selections could not be checked.";
      }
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
  <PageHeader title="Audit Logs">
    {#snippet slotTitle()}
      <div class="flex flex-wrap items-baseline gap-2">
        <h1 class="text-xl font-semibold">Audit Logs</h1>
        {#if resultCount !== undefined}
          <span class="text-muted-foreground text-xs" role="status">
            {resultCountIsMinimum ? "At least " : ""}{resultCount.toLocaleString()}
            {resultCount === 1 ? "result" : "results"}
          </span>
        {/if}
      </div>
    {/snippet}
  </PageHeader>

  <div role="toolbar" aria-label="Audit log filters" class="flex flex-wrap items-center gap-1.5">
    <DateTimeRangePicker
      {start}
      {end}
      onApply={(from, to) => onFilter({ filters: timeFilters(from, to) })}
      onClear={() => {
        if (filters.event_timestamp__gte !== undefined || filters.event_timestamp__lte !== undefined) {
          return onFilter({ filters: timeFilters() });
        }
      }}
    />

    <AuditHierarchyFilter
      label="Project"
      dataSource={projectsBackendDataSource}
      displayKey="name"
      listOptions={{ sort: ["name", "id"], fields: { [ProjectRecord.type]: ["name"] } }}
      values={projectIds}
      busy={hierarchyBusy}
      extraSelection={noProject ? "No project" : undefined}
      onChange={(ids) => changeHierarchy("project_id", ids)}
      onClear={async () => {
        noProject = false;
        if (projectIds.length) await changeHierarchy("project_id", []);
      }}
    >
      {#snippet extra()}
        <div class="flex items-center gap-2 px-3 py-1.5">
          <Checkbox
            id="audit-no-project"
            class="rounded-sm shadow-none"
            checked={noProject}
            disabled={hierarchyBusy}
            onCheckedChange={(checked) => (noProject = checked)}
          />
          <label for="audit-no-project" class="text-sm">No project</label>
        </div>
        <p class="text-muted-foreground px-3 pb-1 text-xs">
          No project is a preview. Project IDs still filter results.
        </p>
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
        onChange={(ids) => {
          annotationIds = ids;
        }}
        preview
      />
    {/key}

    <MultipleSelectDatasourceField
      name="audit-log-accounts"
      class="w-auto"
      dataSource={accountsBackendDataSource}
      displayKey="name"
      values={accountIds.map(String)}
      searchable
      searchKeyWithOperation="email__match"
      searchPlaceholder="Search by email"
      listOptions={{ filters: { role_name__nin: ["system"] }, sort: ["name"] }}
    >
      {#snippet slotLabel()}{/snippet}
      {#snippet slotTrigger({ selectedChoices })}
        <span
          class={buttonVariants({
            variant: "outline",
            size: "sm",
            class: accountIds.length ? "border-primary bg-primary/5" : undefined,
          })}
        >
          <span class="text-muted-foreground">Account:</span>
          <span class="max-w-48 truncate">
            {accountIds.length
              ? (selectedChoices?.find((choice) => String(choice.value) === String(accountIds[0]))?.label ??
                accountIds[0])
              : "All"}{accountIds.length > 1 ? ` +${accountIds.length - 1}` : ""}
          </span>
          <ChevronDownIcon class="text-muted-foreground size-3" />
        </span>
      {/snippet}
      {#snippet slotFooter({ hasMore, loading, loadMore })}
        <div class="border-t px-2 py-1">
          {#if hasMore}
            <Button variant="ghost" size="sm" disabled={loading} onclick={loadMore}>Load more</Button>
          {/if}
          <div class="flex items-center justify-between gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={!accountIds.length}
              onclick={() => onFilter({ filters: accountFilters([]) })}>Clear filter</Button
            >
            {#if accountIds.length}
              <span class="text-muted-foreground text-xs">{accountIds.length} selected</span>
            {/if}
          </div>
        </div>
      {/snippet}
      {#snippet slotChoice({ choice })}
        {@const id = Number(choice.value)}
        {@const selected = accountIds.includes(id)}
        <CommandItem
          value={String(choice.value)}
          onSelect={() =>
            onFilter({
              filters: accountFilters(selected ? accountIds.filter((value) => value !== id) : [...accountIds, id]),
            })}
        >
          {#if choice.data}
            <AccountAvatar name={choice.data.name} email={choice.data.email} showName showEmail size="sm" />
          {/if}
          <CheckIcon class={selected ? "ml-auto size-4" : "ml-auto size-4 opacity-0"} />
          <span class="sr-only">{selected ? "Selected" : "Unselected"}</span>
        </CommandItem>
      {/snippet}
    </MultipleSelectDatasourceField>

    <AuditEventFilter bind:selected={previewEvents} {depth} />

    <Button
      variant="link"
      size="sm"
      disabled={hierarchyBusy || (!clearKeys.length && !hasPreviewSelection)}
      onclick={async () => {
        noProject = false;
        annotationIds = [];
        previewEvents = [];
        hierarchyError = "";
        if (!clearKeys.length) return;
        await onFilter({
          filters: Object.fromEntries(clearKeys.map((key) => [key, undefined])),
        });
      }}>Clear all</Button
    >
  </div>
  {#if hasPreviewSelection}
    <p class="text-muted-foreground text-xs" role="status">
      No project, Annotation ID, and Event previews do not affect the current results.
    </p>
  {/if}
  {#if hierarchyError}
    <p class="text-destructive text-xs" role="alert">{hierarchyError}</p>
  {/if}
</div>

<style>
  :global(#datasource-table-toolbar-actions):has(> .audit-log-controls) {
    margin-inline-start: 0;
    min-width: 0;
  }
</style>

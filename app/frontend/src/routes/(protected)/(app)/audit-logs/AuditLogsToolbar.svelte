<script lang="ts">
  import { page } from "$app/state";
  import { parseDate } from "@internationalized/date";
  import { CheckIcon, ChevronDownIcon } from "@lucide/svelte";
  import type { DateRange } from "bits-ui";
  import {
    endOfDay,
    endOfMonth,
    endOfWeek,
    format,
    isValid,
    parseISO,
    startOfDay,
    startOfMonth,
    startOfWeek,
    subDays,
    subHours,
    subMonths,
    subWeeks,
  } from "date-fns";
  import { onDestroy } from "svelte";

  import AccountAvatar from "@/components/app/iam/accounts/avatars/account-avatar.svelte";
  import MultipleSelectDatasourceField from "@/components/app/forms/fields/select/multiple/multiple-select-datasource-field.svelte";
  import { Button, buttonVariants } from "@/components/ui/button";
  import { CommandItem } from "@/components/ui/command";
  import { Input } from "@/components/ui/input";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
  import RangeCalendar from "@/components/ui/range-calendar/range-calendar.svelte";
  import { convertSearchParamsToHash } from "@/utils/uri";
  import PageHeader from "@/components/app/page/page-header.svelte";

  import AuditHierarchyFilter from "@/components/app/audit/audits/auditHierarchyFilter.svelte";
  import AuditEventFilter from "@/components/app/audit/audits/auditEventFilter.svelte";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { AnnotationRecord, annotationsBackendDataSource } from "@/data/model/dataset/annotations/record";
  import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
  import { ProjectRecord, projectsBackendDataSource } from "@/data/model/dataset/projects/project-record";
  import { AccountRecord, accountsBackendDataSource } from "@/data/model/iam/accounts/record";
  import type { Record } from "@/data/model/Record";

  import type { DataListSource } from "@/data/DataSource";
  import type { FilterDataSourceParams, TablePreferences } from "@/components/app/datasource-table/types";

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

  const timePresets: { [label: string]: (now: Date) => [Date, Date] } = {
    "Last hour": (now) => [subHours(now, 1), now],
    "Last 24 hours": (now) => [subHours(now, 24), now],
    Today: (now) => [startOfDay(now), endOfDay(now)],
    Yesterday: (now) => [startOfDay(subDays(now, 1)), endOfDay(subDays(now, 1))],
    "This week": (now) => [startOfWeek(now, { weekStartsOn: 1 }), endOfWeek(now, { weekStartsOn: 1 })],
    "Last week": (now) => [
      startOfWeek(subWeeks(now, 1), { weekStartsOn: 1 }),
      endOfWeek(subWeeks(now, 1), { weekStartsOn: 1 }),
    ],
    "This month": (now) => [startOfMonth(now), endOfMonth(now)],
    "Last month": (now) => [startOfMonth(subMonths(now, 1)), endOfMonth(subMonths(now, 1))],
  };

  const urlFilters = $derived(convertSearchParamsToHash(page.url.searchParams));
  const annotationIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  let timeOpen = $state(false);
  let draftRange = $state<DateRange>();
  let fromTime = $state("");
  let toTime = $state("");
  // These selections are UI previews until the audit endpoint supports their semantics.
  let noProject = $state(false);
  let annotationIds = $state<string[]>([]);
  let previewEvents = $state<string[]>([]);
  let hierarchyBusy = $state(false);
  let hierarchyError = $state("");
  let destroyed = false;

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

  function openTimeFilter(open: boolean, start: Date | undefined, end: Date | undefined) {
    timeOpen = open;
    if (!open) return;

    draftRange = {
      start: start && parseDate(format(start, "yyyy-MM-dd")),
      end: end && parseDate(format(end, "yyyy-MM-dd")),
    };
    fromTime = start && +start !== +startOfDay(start) ? format(start, "HH:mm") : "";
    toTime = end && format(end, "HH:mm:ss") !== "23:59:59" ? format(end, "HH:mm") : "";
  }

  function draftTimeFilters() {
    if (!draftRange?.start || !draftRange.end) return;

    const start = parseISO(`${draftRange.start}T${fromTime || "00:00"}`);
    const end = toTime ? parseISO(`${draftRange.end}T${toTime}`) : endOfDay(parseISO(draftRange.end.toString()));
    if (start <= end) return timeFilters(start, end);
  }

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
    <Popover open={timeOpen} onOpenChange={(open) => openTimeFilter(open, start, end)}>
      <PopoverTrigger
        class={buttonVariants({
          variant: "outline",
          size: "sm",
          class: start || end ? "border-primary bg-primary/5" : undefined,
        })}
      >
        <span class="text-muted-foreground">Time range:</span>
        {#if start || end}
          <span class="max-w-48 truncate"
            >{start ? format(start, "d MMM yyyy HH:mm") : "Any start"} – {end
              ? format(end, "d MMM yyyy HH:mm")
              : "Any end"}</span
          >
        {:else}
          <span>All time</span>
        {/if}
        <ChevronDownIcon class="text-muted-foreground size-3" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        class="max-h-[var(--bits-popover-content-available-height)] w-max max-w-[calc(100vw-2rem)] overflow-y-auto"
      >
        <form
          onsubmit={async (event) => {
            event.preventDefault();
            const bounds = draftTimeFilters();
            if (!bounds) return;
            timeOpen = false;
            await onFilter({ filters: bounds });
          }}
        >
          <div class="flex flex-wrap gap-3">
            <div class="flex flex-col items-start gap-1">
              {#each Object.entries(timePresets) as [label, range] (label)}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onclick={async () => {
                    timeOpen = false;
                    await onFilter({ filters: timeFilters(...range(new Date())) });
                  }}>{label}</Button
                >
              {/each}
            </div>
            <div>
              <RangeCalendar bind:value={draftRange} weekStartsOn={1} />
              <div class="flex gap-2 border-t pt-2">
                <label class="grid gap-1 text-sm">
                  From
                  <Input type="time" step={300} bind:value={fromTime} />
                </label>
                <label class="grid gap-1 text-sm">
                  To
                  <Input type="time" step={300} bind:value={toTime} />
                </label>
              </div>
              <p class="text-muted-foreground mt-1 text-xs">Optional times in 5-minute steps, local time</p>
            </div>
          </div>
          <div class="mt-3 flex justify-between border-t pt-3">
            <Button
              type="button"
              variant="ghost"
              onclick={async () => {
                draftRange = undefined;
                fromTime = "";
                toTime = "";
                if (filters.event_timestamp__gte !== undefined || filters.event_timestamp__lte !== undefined) {
                  await onFilter({ filters: timeFilters() });
                }
              }}>Clear filter</Button
            >
            <Button type="submit" disabled={!draftTimeFilters()}>Apply</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>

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
        <div class="flex items-center gap-2 px-2 py-1">
          <Checkbox
            id="audit-no-project"
            checked={noProject}
            disabled={hierarchyBusy}
            onCheckedChange={(checked) => (noProject = checked)}
          />
          <label for="audit-no-project" class="text-sm">No project</label>
        </div>
        <p class="text-muted-foreground px-2 pb-1 text-xs">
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

<script lang="ts">
  import { page } from "$app/state";
  import { onDestroy } from "svelte";
  import { ArrowUpDownIcon } from "@lucide/svelte";

  import AccountAvatar from "@/components/app/iam/accounts/avatars/account-avatar.svelte";
  import { Button } from "@/components/ui/button";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import DateTimeRangePicker from "@/components/app/forms/fields/picker/DateTimeRangePicker.svelte";

  import AuditMultiSelectFilter from "@/components/app/audit/audits/_AuditMultiSelectFilter.svelte";
  import AuditEventFilter from "@/components/app/audit/audits/_AuditEventFilter.svelte";
  import { annotationIdPattern } from "@/data/model/audit/logs/constants";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { AnnotationRecord, annotationsBackendDataSource } from "@/data/model/dataset/annotations/record";
  import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
  import { ProjectRecord, projectsBackendDataSource } from "@/data/model/dataset/projects/project-record";
  import { AccountRecord, accountsBackendDataSource } from "@/data/model/iam/accounts/record";

  import type { FilterDataSourceParams, TablePreferences } from "@/components/app/datasource-table/types";

  import { AuditLogsToolbarController } from "./audit-logs-toolbar-controller.svelte";

  // Props
  let {
    tablePreferences,
    onFilter,
  }: {
    tablePreferences?: TablePreferences;
    onFilter: (params: FilterDataSourceParams) => Promise<void>;
  } = $props();

  const controller = new AuditLogsToolbarController(
    () => tablePreferences,
    () => page.url,
    (params) => onFilter(params),
  );

  onDestroy(() => controller.dispose());
</script>

<div class="audit-log-controls flex min-w-0 flex-col gap-2">
  <div role="toolbar" aria-label="Audit log filters" class="flex flex-wrap items-center gap-2">
    <DateTimeRangePicker
      bind:open={() => controller.activeFilter === "time", (open) => controller.setFilterOpen("time", open)}
      onCloseAutoFocus={(event) => controller.restoreFilterFocus("time", event)}
      onInteractOutside={controller.handleFilterOutside}
      start={controller.start}
      end={controller.end}
      onApply={controller.applyTime}
      onClear={controller.clearTime}
      triggerIcon={ArrowUpDownIcon}
    ></DateTimeRangePicker>

    <AuditMultiSelectFilter
      label="Project"
      bind:open={() => controller.activeFilter === "project", (open) => controller.setFilterOpen("project", open)}
      onCloseAutoFocus={(event) => controller.restoreFilterFocus("project", event)}
      onInteractOutside={controller.handleFilterOutside}
      dataSource={projectsBackendDataSource}
      displayKey="name"
      listOptions={{ sort: ["name"], fields: { [ProjectRecord.type]: ["name"] } }}
      values={controller.projectIds}
      busy={controller.hierarchyBusy}
      extraSelection={controller.noProject ? "No project" : undefined}
      onChange={(ids) => controller.changeHierarchy("project_id", ids)}
      onClear={() => controller.changeHierarchy("project_id", [], false)}
    >
      {#snippet extra()}
        <div class="flex items-center gap-2 px-3 py-1.5">
          <Checkbox
            id="audit-no-project"
            class="rounded-sm shadow-none"
            checked={controller.noProject}
            disabled={controller.hierarchyBusy}
            onCheckedChange={controller.setNoProject}
          />
          <label for="audit-no-project" class="text-sm">No project</label>
        </div>
      {/snippet}
    </AuditMultiSelectFilter>

    {#if controller.noProjectOnly}
      {#each ["Dataset", "Entry", "Annotation ID"] as label (label)}
        <Button variant="outline" class="text-muted-foreground font-normal" disabled>
          {label}
          <ArrowUpDownIcon />
        </Button>
      {/each}
    {:else}
      {#key JSON.stringify(controller.datasetScope)}
        <AuditMultiSelectFilter
          label="Dataset"
          bind:open={() => controller.activeFilter === "dataset", (open) => controller.setFilterOpen("dataset", open)}
          onCloseAutoFocus={(event) => controller.restoreFilterFocus("dataset", event)}
          onInteractOutside={controller.handleFilterOutside}
          dataSource={datasetsBackendDataSource}
          displayKey="name"
          listOptions={{
            filters: controller.datasetScope,
            sort: ["name"],
            fields: { [DatasetRecord.type]: ["name"] },
          }}
          values={controller.datasetIds}
          busy={controller.hierarchyBusy}
          onChange={(ids) => controller.changeHierarchy("dataset_id", ids)}
        />
      {/key}

      {#key JSON.stringify(controller.entryScope)}
        <AuditMultiSelectFilter
          label="Entry"
          bind:open={() => controller.activeFilter === "entry", (open) => controller.setFilterOpen("entry", open)}
          onCloseAutoFocus={(event) => controller.restoreFilterFocus("entry", event)}
          onInteractOutside={controller.handleFilterOutside}
          searchPlaceholder="Search entries"
          dataSource={entriesBackendDataSource}
          displayKey="name"
          listOptions={{ filters: controller.entryScope, sort: ["name"], fields: { [EntryRecord.type]: ["name"] } }}
          values={controller.entryIds}
          busy={controller.hierarchyBusy}
          onChange={(ids) => controller.changeHierarchy("entry_id", ids)}
        />
      {/key}

      {#key JSON.stringify(controller.annotationScope)}
        <AuditMultiSelectFilter
          label="Annotation ID"
          bind:open={
            () => controller.activeFilter === "annotation", (open) => controller.setFilterOpen("annotation", open)
          }
          onCloseAutoFocus={(event) => controller.restoreFilterFocus("annotation", event)}
          onInteractOutside={controller.handleFilterOutside}
          dataSource={annotationsBackendDataSource}
          displayKey="id"
          listOptions={{
            filters: controller.annotationScope,
            sort: ["id"],
            fields: { [AnnotationRecord.type]: ["id"] },
          }}
          values={controller.annotationIds}
          busy={controller.hierarchyBusy}
          searchKey="id"
          searchPlaceholder="Enter an exact annotation ID"
          searchValidator={(value) => annotationIdPattern.test(value)}
          emptySearchText="Enter an annotation ID"
          invalidSearchText="Enter a valid annotation ID"
          onChange={controller.setAnnotations}
        />
      {/key}
    {/if}

    <AuditMultiSelectFilter
      label="Account"
      bind:open={() => controller.activeFilter === "account", (open) => controller.setFilterOpen("account", open)}
      onCloseAutoFocus={(event) => controller.restoreFilterFocus("account", event)}
      onInteractOutside={controller.handleFilterOutside}
      dataSource={accountsBackendDataSource}
      displayKey="name"
      values={controller.accountIds.map(String)}
      searchKey="email__match"
      searchPlaceholder="Search by email"
      listOptions={{ filters: { role_name__nin: ["system"] }, sort: ["name"] }}
      onChange={controller.setAccounts}
    >
      {#snippet option(choice)}
        {#if choice.data instanceof AccountRecord}
          <AccountAvatar name={choice.data.name} email={choice.data.email} showName showEmail size="sm" />
        {/if}
      {/snippet}
    </AuditMultiSelectFilter>

    <AuditEventFilter
      bind:open={() => controller.activeFilter === "event", (open) => controller.setFilterOpen("event", open)}
      onCloseAutoFocus={(event) => controller.restoreFilterFocus("event", event)}
      onInteractOutside={controller.handleFilterOutside}
      selected={controller.selectedEvents}
      depth={controller.depth}
      onChange={controller.setEvents}
    />

    <Button
      variant="link"
      size="sm"
      disabled={controller.hierarchyBusy || !controller.hasFilters}
      onclick={controller.clearAll}
    >
      Clear all
    </Button>
  </div>
  {#if controller.hierarchyError}
    <p class="text-destructive text-xs" role="alert">{controller.hierarchyError}</p>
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

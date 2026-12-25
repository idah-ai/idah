<script lang="ts">
  import { page } from "$app/state";
  import { today } from "@/utils/date";
  import { LayoutListIcon } from "@lucide/svelte";
  import { getContext, onMount } from "svelte";

  import { resolve } from "$app/paths";

  import DataView from "@/components/app/data-view/data-view.svelte";
  import DatasetEntriesAnnotationErrorAlert from "@/components/app/datasets/entries/alerts/DatasetEntriesAnnotationErrorAlert.svelte";
  import EntriesFilterToolbar from "@/components/app/datasets/entries/toolbar/_EntryFilterToolbar.svelte";
  import EntryCard from "@/components/app/datasets/entries/cards/EntryCard.svelte";
  import PageHeader from "@/components/app/page/page-header.svelte";
  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import UploadEntryButton from "@/components/app/datasets/entries/button/_UploadEntryButton.svelte";

  import { projectBreadcrumb } from "@/components/app/page/breadcrumbs/constants";
  import { pageBreadcrumbsStore } from "@/components/app/page/breadcrumbs/stores";

  import { createEntriesController } from "@/components/app/datasets/entries/overlays/entries-list.svelte";
  import { EntrySelection } from "@/components/app/datasets/entries/util/entry-selection.svelte";
  import { invalidAnnotationFilterChanges } from "@/components/app/datasets/entries/util/invalid-annotation-filter";
  import { issueCountsByEntry } from "@/components/app/datasets/entries/util/issue-counts";
  import { DatasetRecord } from "@/data/model/dataset/dataset-record";
  import { entryStatBackendDataSource, EntryStatRecord } from "@/data/model/dataset/entry-stats/record";
  import { ProjectRecord } from "@/data/model/dataset/projects/project-record";
  import { refetches } from "@/utils/refetch";
  import { authStatus } from "@/security/AuthContext";

  // Contexts
  const project: ProjectRecord = getContext("project");
  const dataset: DatasetRecord = getContext("dataset");

  const projectId = page.params.projectId as string;
  const datasetId = page.params.datasetId as string;

  // Generic list controller (owns filters/sort/pagination/url-sync/persistence/refetch);
  // DataView drives its lifecycle. Entry-specific derivations live in EntrySelection.
  const controller = createEntriesController(datasetId);
  const sel = new EntrySelection(controller);

  // Auth-gated flags (resolved on mount)
  let canUpdateEntry = $state(false);
  let canDeleteEntry = $state(false);
  const showInvalidAnnotations = $derived(
    controller.filters.has_invalid_annotation === true || controller.filters.has_invalid_annotation === "true",
  );
  let issueCounts = $state<Record<string, number>>({});
  let issueCountsError = $state(false);
  let canExportEntry = $state(false);

  $effect(() => {
    const entryIds = controller.response.data.map((entry) => entry.id);
    if (entryIds.length === 0) {
      issueCounts = {};
      issueCountsError = false;
      return;
    }

    let cancelled = false;
    issueCounts = {};
    issueCountsError = false;
    void entryStatBackendDataSource
      .list({
        fields: { [EntryStatRecord.type]: ["entry_id", "value"] },
        filters: { entry_id__in: entryIds, key__eq: "label_config_issue.count" },
        pagination: { page: 1, itemsPerPage: entryIds.length },
        noCache: true,
      })
      .then((response) => {
        if (!cancelled) issueCounts = issueCountsByEntry(entryIds, response.data);
      })
      .catch(() => {
        if (!cancelled) issueCountsError = true;
      });

    return () => {
      cancelled = true;
    };
  });

  pageBreadcrumbsStore.set([
    projectBreadcrumb,
    { label: project.name, href: resolve(`/projects/${projectId}/datasets`) },
    { label: "Datasets", href: resolve(`/projects/${projectId}/datasets`) },
    { label: dataset.name, href: resolve(`/projects/${projectId}/datasets/${datasetId}/entries`) },
    { label: "Entries" },
  ]);

  onMount(async () => {
    const account = $authStatus.authContext;
    [canUpdateEntry, canDeleteEntry, canExportEntry] = await Promise.all([
      account?.canOnProject("update", "dataset:entries", projectId, "project_owner") || Promise.resolve(false),
      account?.canOnProject("delete", "dataset:entries", projectId, "project_owner") || Promise.resolve(false),
      account?.canOnProject("create", "sync:exports", projectId, "project_owner") || Promise.resolve(false),
    ]);
  });

  async function handleInvalidAnnotationFilterChange(checked: boolean) {
    await controller.applyFilter({
      filters: invalidAnnotationFilterChanges(controller.filters, checked),
    });
  }
</script>

{#key $refetches.entries.list}
  <DatasetEntriesAnnotationErrorAlert
    {datasetId}
    checked={showInvalidAnnotations}
    onCheckedChange={handleInvalidAnnotationFilterChange}
  />
{/key}

{#if issueCountsError}
  <p class="text-destructive text-sm" role="status">Could not load annotation error counts.</p>
{/if}

<PageHeader title="Datasets">
  {#snippet slotTitle()}
    {#if !showInvalidAnnotations}
      <EntriesFilterToolbar {controller} {sel} {canUpdateEntry} {canDeleteEntry} {canExportEntry} {projectId} />
    {/if}
  {/snippet}
</PageHeader>

<DataView {controller}>
  {#snippet DataSlot({ record })}
    <EntryCard
      entry={record}
      annotationErrorCount={issueCounts[record.id] ?? 0}
      today={$today}
      selectedEntryIds={controller.selectedIds}
      onRowSelect={controller.toggleSelect.bind(controller)}
      onEntryUpdated={controller.fetch.bind(controller)}
    />
  {/snippet}

  {#snippet EmptyState({ isFiltering })}
    <ResponseBlock
      icon={LayoutListIcon}
      title={isFiltering ? "No entries found" : "No entries yet"}
      description={isFiltering ? "Try adjusting your filters." : "Please add entries to get started."}
    >
      {#snippet actions()}
        {#if !isFiltering}
          <UploadEntryButton />
        {/if}
      {/snippet}
    </ResponseBlock>
  {/snippet}
</DataView>

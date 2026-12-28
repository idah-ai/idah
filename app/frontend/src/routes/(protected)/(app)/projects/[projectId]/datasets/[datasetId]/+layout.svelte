<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { onDestroy, onMount, setContext, type Snippet } from "svelte";

  import DatasetModalityBadge from "@/components/app/datasets/badges/DatasetModalityBadge.svelte";
  import ProjectDatasetDropdownMenu from "@/components/app/datasets/dropdowns/project-dataset-dropdown-menu.svelte";
  import PageHeader from "@/components/app/page/page-header.svelte";
  import PageLoading from "@/components/app/page/page-loading.svelte";
  import DatasetStatsSyncAlert from "@/components/app/datasets/alerts/DatasetStatsSyncAlert.svelte";
  import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
  import Text from "@/components/ui/text/Text.svelte";

  import { datasetTabs, type DatasetTab } from "@/components/app/datasets/tabs/dataset.tabs";
  import { clearCache } from "@/data/Cache";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { entriesBasePath } from "@/data/model/dataset/entries/record";
  import { authStatus } from "@/security/AuthContext";
  import {
    datasetStatsSyncContext,
    statsSyncPollDelay,
    type DatasetStatsSyncContext,
  } from "@/utils/dataset-stats-sync.svelte";

  import { refetches } from "@/utils/refetch";

  // Props
  interface Props {
    children: Snippet;
  }
  let { children }: Props = $props();

  // Variables
  let projectId: string = $derived(page.params.projectId as string);
  let datasetId: string = $derived(page.params.datasetId as string);
  let tabs = $state(datasetTabs);
  let activeTab: DatasetTab = $derived(page.url.pathname.split("/").pop() as DatasetTab);

  // Records
  let dataset: DatasetRecord = $state(new DatasetRecord());
  let statsSyncing = $state(false);
  let statsSyncWarning = $state(false);
  let statsSyncPolling = false;
  let statsSyncFailures = 0;
  let statsSyncStartedAt = 0;
  let statsSyncTimeout: ReturnType<typeof setTimeout> | undefined;
  // Callbacks to run once when the current sweep ends (e.g. reload the counts).
  const sweepEndCallbacks = new Set<() => void>();

  const statsSyncContext: DatasetStatsSyncContext = {
    start: (onSweepEnd) => {
      if (onSweepEnd) sweepEndCallbacks.add(onSweepEnd);
      startStatsSyncPolling();
    },
  };

  setContext(datasetStatsSyncContext, statsSyncContext);

  $effect(() => {
    setContext("dataset", dataset);
  });

  // Lifecycle
  onMount(async () => {
    const currentAccount = $authStatus.authContext;
    const canUpdateDataset = await currentAccount?.canOnProject(
      "update",
      "dataset:datasets",
      projectId,
      "project_owner",
    );

    if (!canUpdateDataset) {
      tabs = datasetTabs.filter((tab) => tab.value !== "labels" && tab.value !== "feedback-configuration");
    }
  });

  // Functions
  async function fetchData() {
    const datasetRes = await datasetsBackendDataSource.get(datasetId, {
      fields: {
        [DatasetRecord.type]: ["name", "modality", "syncing_stats", "delivery_date", "feedback_configuration"],
      },
      noCache: true,
    });
    dataset = datasetRes.data;
    if (dataset.syncing_stats) startStatsSyncPolling();
    return dataset;
  }

  function stopStatsSyncPolling(): void {
    statsSyncPolling = false;
    if (statsSyncTimeout) clearTimeout(statsSyncTimeout);
    statsSyncTimeout = undefined;
  }

  /**
   * Call only when the server reported `syncing_stats: true` (on load, or in the
   * labeling-config save response). The backend sets the flag in that request,
   * so the first `false` read means the sweep is done.
   */
  function startStatsSyncPolling(): void {
    statsSyncing = true;
    if (statsSyncPolling) return;

    statsSyncPolling = true;
    statsSyncStartedAt = Date.now();
    statsSyncFailures = 0;
    statsSyncWarning = false;
    scheduleStatsSyncPoll();
  }

  function scheduleStatsSyncPoll(): void {
    const delay = statsSyncPollDelay(Date.now() - statsSyncStartedAt);
    statsSyncTimeout = setTimeout(() => void pollStatsSync(), delay);
  }

  async function pollStatsSync(): Promise<void> {
    if (!statsSyncPolling) return;

    try {
      const datasetRes = await datasetsBackendDataSource.get(datasetId, {
        fields: {
          [DatasetRecord.type]: ["syncing_stats"],
        },
        noCache: true,
      });
      if (!statsSyncPolling) return;

      statsSyncFailures = 0;
      statsSyncWarning = false;

      if (!datasetRes.data.syncing_stats) {
        statsSyncing = false;
        stopStatsSyncPolling();
        clearCache(entriesBasePath);
        $refetches.entries.list = new Date();
        // The sweep is over: let the page refresh its counts, then forget the
        // callbacks so a later sweep does not run stale ones.
        for (const cb of sweepEndCallbacks) cb();
        sweepEndCallbacks.clear();
        return;
      }
    } catch {
      statsSyncFailures += 1;
      statsSyncWarning = statsSyncFailures >= 3;
    }

    if (statsSyncPolling) {
      scheduleStatsSyncPoll();
    }
  }

  onDestroy(stopStatsSyncPolling);

  /**
   * Tabs are a view of the URL, never their own state.
   *
   * bits-ui activates a trigger optimistically, before any navigation resolves. That would
   * strand the tab on a destination the router never reached — the labels page cancels
   * navigation when there are unsaved changes, so cancelling the prompt used to leave the
   * tab on the page the user never went to.
   *
   * Preventing the event stops that activation: svelte-toolbelt's `composeHandlers` runs our
   * handler before the primitive's and skips the rest once `defaultPrevented` is set. The
   * tab therefore only moves when `activeTab` recomputes from a URL that actually changed.
   */
  function selectTab(event: Event, value: DatasetTab): void {
    event.preventDefault();
    if (value === activeTab) return;

    goto(resolve(`/projects/${projectId}/datasets/${datasetId}/${value}`));
  }
</script>

{#key $refetches.datasets.get}
  {#await fetchData()}
    <PageLoading />
  {:then datasetRecord}
    <div class="space-y-6">
      {#if statsSyncing}
        <DatasetStatsSyncAlert warning={statsSyncWarning} />
      {/if}

      <PageHeader>
        {#snippet slotTitle()}
          <div class="flex items-center gap-2">
            <Text size="h2" weight="semibold">{datasetRecord.name}</Text>
            <DatasetModalityBadge modality={datasetRecord.modality} />
            <ProjectDatasetDropdownMenu {datasetId} datasetName={datasetRecord.name} {projectId} align="center" />
          </div>
        {/snippet}
      </PageHeader>

      <!-- One-way: the URL owns the selection, so a cancelled navigation leaves it untouched. -->
      <Tabs value={activeTab} activationMode="manual">
        <TabsList>
          {#each tabs as { label, value } (value)}
            <TabsTrigger
              {value}
              onclick={(event) => selectTab(event, value)}
              onkeydown={(event) => {
                /* Enter/Space would otherwise activate optimistically and swallow the click. */
                if (event.key !== "Enter" && event.key !== " ") return;
                selectTab(event, value);
              }}
            >
              {label}
            </TabsTrigger>
          {/each}
        </TabsList>
      </Tabs>

      {@render children()}
    </div>
  {/await}
{/key}

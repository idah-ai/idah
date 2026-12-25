<script lang="ts">
  import { GalleryVerticalEndIcon } from "@lucide/svelte";
  import { format } from "date-fns";
  import { untrack } from "svelte";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import LabelConfigEditor from "@/components/app/datasets/labels/label-config-editor.svelte";
  import { LabelConfigController } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import {
    LabelConfigVersionsView,
    resolveDefaultVersionId,
    type VersionConfigLoader,
  } from "@/components/app/datasets/labels/label-config-versions-view.svelte";
  import { versionBadges } from "@/components/app/datasets/labels/label-config-version.utils";
  import Badge from "@/components/ui/badge/badge.svelte";
  import Button from "@/components/ui/button/button.svelte";

  import { cn } from "@/utils";
  import { showActionFailedToast } from "@/utils/error/error.toasts";

  import type { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";
  import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { Resource, Scope } from "@/security/types";

  // The version list and its read-only config view, shared by the dataset labels
  // page and the template management sheet. The host owns the list (and its
  // source); this panel only renders it and loads a version's config on open.
  interface Props {
    /** The versions to show, newest first by version number. */
    versions: LabelConfigVersionRecord[];
    modality: string;
    shapes: ModalityShapes;
    tagging: ModalityTagging;
    modalityLabel: string;
    permission: { resource: Resource; scopes?: Scope[]; projectId?: string; minRole?: string };
    /** The version the dataset currently points at, badged "In use". */
    inUseVersionId?: string | null;
    /**
     * The version the host wants selected by default (the dataset page passes the
     * one in use; the template sheet passes nothing → the latest). Falls back to
     * the latest when it is not in the list.
     */
    defaultVersionId?: string | null;
    /** Whether the Versions tab is open. Configs are loaded only once it is. */
    active?: boolean;
    /** Optional heading above the list. */
    heading?: string | null;
    /** Optional note below the list. */
    note?: string | null;
    /** Optional empty state, shown when there are no versions. */
    emptyTitle?: string;
    emptyDescription?: string;
    /** Load a version's config when it is opened. Defaults to the version's
     *  embedded config (the sheet includes it; the page fetches it on demand). */
    loadConfig?: VersionConfigLoader;
  }
  let {
    versions,
    modality,
    shapes,
    tagging,
    modalityLabel,
    permission,
    inUseVersionId = null,
    defaultVersionId = null,
    active = true,
    heading = null,
    note = null,
    emptyTitle = "No versions",
    emptyDescription = "There are no versions to show.",
    loadConfig,
  }: Props = $props();

  // A separate controller for the read-only version view, so viewing an old
  // version never changes, resets or marks the config being edited elsewhere.
  const versionController = new LabelConfigController();
  const view = new LabelConfigVersionsView(
    (config) => versionController.load(config),
    (error) => showActionFailedToast(error),
  );

  const orderedVersions = $derived([...versions].sort((a, b) => b.version - a.version));
  const latestVersionId = $derived(orderedVersions[0]?.id ?? null);
  const resolvedDefaultId = $derived(
    resolveDefaultVersionId(
      defaultVersionId,
      orderedVersions.map((version) => version.id),
      latestVersionId,
    ),
  );
  const selectedVersion = $derived(orderedVersions.find((version) => version.id === view.selectedVersionId) ?? null);

  // Follow the host's default (the version in use, or the latest) until the user
  // picks a version themselves.
  $effect(() => {
    view.followDefault(resolvedDefaultId);
  });

  // Load the selected version's config, but only while the tab is open. A list
  // refresh that keeps the same selection does not fire a duplicate request.
  $effect(() => {
    const id = view.selectedVersionId;
    const isActive = active;
    if (!isActive || !id) return;
    untrack(() => {
      const version = orderedVersions.find((v) => v.id === id);
      if (version) void view.load(version, loadConfig);
    });
  });

  /** Show a version in the read-only view, remembering the user's choice. */
  function pickVersion(id: string) {
    view.pick(id);
  }

  /** Re-load the selected version after a failed load. */
  function retryLoad() {
    if (selectedVersion) void view.load(selectedVersion, loadConfig);
  }
</script>

<div class="flex h-full min-h-0 flex-col gap-2">
  {#if heading}
    <h3 class="text-sm font-medium">{heading}</h3>
  {/if}

  {#if orderedVersions.length === 0}
    <div class="flex h-full items-center justify-center">
      <ResponseBlock icon={GalleryVerticalEndIcon} title={emptyTitle} description={emptyDescription} />
    </div>
  {:else}
    <p class="text-muted-foreground text-xs">Select a version to view its configuration.</p>

    <div class="flex min-h-0 flex-1 gap-4">
      <div class="flex w-48 shrink-0 flex-col gap-1 overflow-y-auto">
        {#each orderedVersions as version (version.id)}
          {@const badges = versionBadges(version.id, { inUseVersionId, latestVersionId })}
          <button
            type="button"
            class={cn(
              "flex flex-col items-start gap-1 rounded-md border p-2 text-left text-sm transition-colors",
              view.selectedVersionId === version.id ? "border-primary bg-accent" : "hover:bg-accent",
            )}
            onclick={() => pickVersion(version.id)}
          >
            <span class="flex w-full items-center gap-2">
              <span class="font-medium">v{version.version}</span>
              {#if badges.inUse}
                <Badge variant="outline" class="ml-auto">In use</Badge>
              {/if}
              {#if badges.latest}
                <Badge variant="secondary" class={badges.inUse ? "" : "ml-auto"}>Latest</Badge>
              {/if}
            </span>
            <span class="text-muted-foreground text-xs">
              {format(new Date(version.created_at), "MMM d, yyyy")}
            </span>
          </button>
        {/each}

        {#if note}
          <p class="text-muted-foreground mt-1 text-xs">{note}</p>
        {/if}
      </div>

      <div class="min-w-0 flex-1">
        {#if !selectedVersion}
          <ResponseBlock
            icon={GalleryVerticalEndIcon}
            title="Select a version"
            description="Pick a version to view its configuration."
          />
        {:else if view.failed}
          <ResponseBlock
            icon={GalleryVerticalEndIcon}
            title="Could not load this version"
            description="The configuration for v{selectedVersion.version} could not be loaded."
          >
            {#snippet actions()}
              <Button variant="outline" size="sm" onclick={retryLoad}>Retry</Button>
            {/snippet}
          </ResponseBlock>
        {:else if view.isLoaded}
          <LabelConfigEditor
            {modality}
            {shapes}
            {tagging}
            {modalityLabel}
            controller={versionController}
            {permission}
            readonly
          />
        {:else}
          <ResponseBlock
            icon={GalleryVerticalEndIcon}
            title="Loading version"
            description="Fetching the configuration…"
          />
        {/if}
      </div>
    </div>
  {/if}
</div>

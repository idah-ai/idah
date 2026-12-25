<script lang="ts">
  import { GalleryVerticalEndIcon } from "@lucide/svelte";
  import { format } from "date-fns";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import LabelConfigEditor from "@/components/app/datasets/labels/label-config-editor.svelte";
  import { LabelConfigController } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import { versionBadges } from "@/components/app/datasets/labels/label-config-version.utils";
  import Badge from "@/components/ui/badge/badge.svelte";

  import { cn } from "@/utils";
  import { showActionFailedToast } from "@/utils/error/error.toasts";

  import type { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";
  import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { IConfig } from "@/plugin/v2/types";
  import type { Resource, Scope } from "@/security/types";

  /** Loads a version's config when it is opened. */
  type VersionConfigLoader = (version: LabelConfigVersionRecord) => Promise<IConfig | undefined> | IConfig | undefined;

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
    heading = null,
    note = null,
    emptyTitle = "No versions",
    emptyDescription = "There are no versions to show.",
    loadConfig,
  }: Props = $props();

  // A separate controller for the read-only version view, so viewing an old
  // version never changes, resets or marks the config being edited elsewhere.
  const versionController = new LabelConfigController();
  let selectedVersionId = $state<string | null>(null);
  let loadingConfig = $state(false);
  // Guards against a slow config load overwriting a newer selection.
  let loadToken = 0;

  const orderedVersions = $derived([...versions].sort((a, b) => b.version - a.version));
  const latestVersionId = $derived(orderedVersions[0]?.id ?? null);
  const selectedVersion = $derived(orderedVersions.find((version) => version.id === selectedVersionId) ?? null);

  /** Show a version in the read-only view. */
  function selectVersion(id: string) {
    const version = orderedVersions.find((v) => v.id === id);
    if (!version) return;
    selectedVersionId = id;

    const loader = loadConfig;
    if (!loader) {
      // The config is embedded in the version (the sheet includes it).
      versionController.load(version.labeling_configuration);
      return;
    }
    void loadVersionConfig(version, loader);
  }

  /** Load a version's config on demand, ignoring a load superseded by a newer one. */
  async function loadVersionConfig(version: LabelConfigVersionRecord, loader: VersionConfigLoader) {
    const token = ++loadToken;
    loadingConfig = true;
    try {
      const config = await loader(version);
      if (token !== loadToken) return;
      versionController.load(config);
    } catch (error) {
      if (token === loadToken) showActionFailedToast(error);
    } finally {
      if (token === loadToken) loadingConfig = false;
    }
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
    <div class="flex min-h-0 flex-1 gap-4">
      <div class="flex w-48 shrink-0 flex-col gap-1 overflow-y-auto">
        {#each orderedVersions as version (version.id)}
          {@const badges = versionBadges(version.id, { inUseVersionId, latestVersionId })}
          <button
            type="button"
            class={cn(
              "flex flex-col items-start gap-1 rounded-md border p-2 text-left text-sm transition-colors",
              selectedVersionId === version.id ? "border-primary bg-accent" : "hover:bg-accent",
            )}
            onclick={() => selectVersion(version.id)}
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
        {#if loadingConfig}
          <ResponseBlock
            icon={GalleryVerticalEndIcon}
            title="Loading version"
            description="Fetching the configuration…"
          />
        {:else if selectedVersion}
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
            title="Select a version"
            description="Pick a version to view its configuration."
          />
        {/if}
      </div>
    </div>
  {/if}
</div>

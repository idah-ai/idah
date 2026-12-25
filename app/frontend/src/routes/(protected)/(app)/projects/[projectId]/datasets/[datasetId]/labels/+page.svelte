<script lang="ts">
  import { beforeNavigate, goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { GalleryVerticalEndIcon, SaveIcon, TriangleAlertIcon } from "@lucide/svelte";
  import { getContext, onMount, untrack } from "svelte";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import LabelConfigTemplateDropdownMenu from "@/components/app/datasets/labels/dropdown-menus/LabelConfigTemplateDropdownMenu.svelte";
  import LabelConfigEditor from "@/components/app/datasets/labels/label-config-editor.svelte";
  import LabelConfigVersionsPanel from "@/components/app/datasets/labels/label-config-versions-panel.svelte";
  import LabelConfigTemplateSaveModal from "@/components/app/datasets/labels/overlays/LabelConfigTemplateSaveModal.svelte";
  import PageHeader from "@/components/app/page/page-header.svelte";
  import PageLoading from "@/components/app/page/page-loading.svelte";
  import Tooltips from "@/components/app/tooltips/tooltips.svelte";
  import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
  import Badge from "@/components/ui/badge/badge.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
  import Can from "@/security/can.svelte";

  import { LabelConfigController } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import {
    isConfirmModalActive,
    showConfirmModal,
  } from "@/components/app/overlays/modals/confirm-modal.service.svelte";
  import { ConfirmModalChoice, confirmModalResult } from "@/components/app/overlays/modals/confirm-modal.types";
  import { clearCache } from "@/data/Cache";
  import { entriesBasePath } from "@/data/model/dataset/entries/record";
  import { entryStatsBasePath } from "@/data/model/dataset/entry-stats/record";
  import { projectBreadcrumb } from "@/components/app/page/breadcrumbs/constants";
  import { pageBreadcrumbsStore } from "@/components/app/page/breadcrumbs/stores";
  import { resourcePath } from "@/data/BackendDataSource";
  import { showToast } from "@/components/ui/toast/index.svelte";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import {
    LabelConfigVersionRecord,
    labelConfigVersionDataSource,
  } from "@/data/model/dataset/label-config-version/record";
  import {
    LabelConfigTemplateRecord,
    labelConfigTemplateDataSource,
  } from "@/data/model/dataset/label-config-template/record";
  import { datasetStatsSyncContext, type DatasetStatsSyncContext } from "@/utils/dataset-stats-sync.svelte";
  import { ProjectRecord } from "@/data/model/dataset/projects/project-record";
  import { pluginsBackendDataSource } from "@/data/model/setting/plugin/record";
  import { refetches } from "@/utils/refetch";
  import { showActionFailedToast } from "@/utils/error/error.toasts";
  import {
    annotationsWithErrorsLabel,
    invalidConfigErrors,
    isInvalidConfigError,
    isNotLatestError,
    isStaleError,
    keepRefreshAction,
    ownVersionsNote,
    versionLabel,
    versionListHeading,
    versionParts,
    versionSource,
    type VersionSource,
  } from "@/components/app/datasets/labels/label-config-version.utils";

  import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { IConfig } from "@/plugin/v2/types";
  import type { Resource } from "@/security/types";

  // Contexts
  const project: ProjectRecord = getContext("project");
  const datasetContext: DatasetRecord = getContext("dataset");
  const datasetStatsSync: DatasetStatsSyncContext = getContext(datasetStatsSyncContext);

  // Variables
  const projectId: string = page.params.projectId as string;
  const datasetId: string = page.params.datasetId as string;

  const controller = new LabelConfigController();
  let dataset = $state<DatasetRecord | null>(null);
  let template = $state<LabelConfigTemplateRecord | null>(null);
  let saving = $state(false);
  let updatingTemplate = $state(false);
  let applying = $state(false);
  let saveAsTemplateOpen = $state(false);
  let modality = $state("");
  let shapes = $state<ModalityShapes>({});
  let tagging = $state<ModalityTagging>({});
  let modalityLabel = $state("");
  let loaded = $state(false);
  // The version the editor's config is based on. Kept separate from the dataset's
  // current version so a "keep" refresh that moved the dataset underneath unsaved
  // edits still saves against the old base and lets the server detect the conflict.
  let editorBaseVersionId = $state<string | null>(null);
  // The selected tab in the editor area: the current editor, or the versions list.
  let activeTab = $state("configuration");
  // The versions list and the source it belongs to. Loaded lazily when the
  // Versions tab is first opened, and refreshed after mutations.
  let versions = $state<LabelConfigVersionRecord[]>([]);
  let versionsSource = $state<VersionSource | null>(null);
  let versionsLoaded = $state(false);
  let versionsLoading = $state(false);
  let ownVersionsCount = $state(0);
  let versionsRequestId = 0;
  // The source of the load currently in flight, so a refresh cannot fire a
  // duplicate request for a list that is already loading.
  let versionsInFlightSource: VersionSource | null = null;
  // The "out of date" prompt is shown once per conflict, not on every refresh.
  let staleMessageShown = false;
  // Set right before re-triggering goto() from the modal so beforeNavigate doesn't re-block it.
  let bypassNavigationGuard = false;

  /** Outcomes of the unsaved-changes prompt, beyond the universal cancel. */
  const UnsavedChangesChoice = {
    Save: "save",
    Discard: "discard",
  } as const;

  const permission: { resource: Resource; projectId: string; minRole: string } = {
    resource: "dataset:datasets",
    projectId,
    minRole: "project_owner",
  };

  // The dataset's current config fails the schema: it can't spread (copy, apply,
  // Save as template) until it is fixed and saved.
  const configInvalid = $derived((dataset?.label_config_schema_errors?.length ?? 0) > 0);
  // The dataset is on the latest version of a shared, non-archived template.
  const onLatestTemplate = $derived(
    !!template &&
      !template.archived &&
      dataset?.label_config_version_owner === "template" &&
      !dataset?.label_config_newer_version_available,
  );
  const canApplyToDatasets = $derived(onLatestTemplate && !configInvalid);
  const canUpdateTemplate = $derived(onLatestTemplate && !configInvalid);
  const annotationsWithErrorsCount = $derived(dataset?.label_config_invalid_count ?? 0);
  // The source of the versions list, from the dataset's current version owner.
  const currentSource = $derived(versionSource(dataset?.label_config_version_owner ?? null));
  // The source the shown list belongs to; null until the first load. The heading
  // and the list are both derived from it, so the two sources never mix.
  const shownSource = $derived(versionsSource ?? currentSource);
  const versionsHeading = $derived(versionListHeading(shownSource, template?.name ?? null));
  const versionsNote = $derived(shownSource === "template" ? ownVersionsNote(ownVersionsCount) : null);

  pageBreadcrumbsStore.set([
    projectBreadcrumb,
    { label: project.name, href: resolve(`/projects/${projectId}/datasets`) },
    { label: "Datasets", href: resolve(`/projects/${projectId}/datasets`) },
    { label: datasetContext.name, href: resolve(`/projects/${projectId}/datasets/${datasetId}/labels`) },
    { label: "Label Editor" },
  ]);

  // Functions
  /**
   * Fetch the dataset (and its template) and update the page. `editor` decides
   * what happens to the editor: `load` (default) replaces the config and selects
   * the first shape; `markSaved` keeps the current selection; `keep` compares the
   * version the editor is based on with the dataset's new version and keeps,
   * loads or warns (used for counts-only refreshes and when the sheet closes).
   */
  async function fetchData(options: { editor?: "load" | "markSaved" | "keep" } = {}): Promise<void> {
    const editor = options.editor ?? "load";
    // Read untracked: fetchData() runs inside the {#await} block, which would
    // otherwise track `dataset` and re-run fetchData every time it is assigned.
    const previousVersionId = untrack(() => dataset?.label_config_version_id ?? null);
    const datasetRes = await datasetsBackendDataSource.get(datasetId, {
      included: ["label_config_version"],
      fields: {
        [DatasetRecord.type]: [
          "modality",
          "labeling_configuration",
          "label_config_version_id",
          "label_config_version_number",
          "label_config_version_owner",
          "label_config_schema_errors",
          "label_config_newer_version_available",
          "label_config_valid_count",
          "label_config_invalid_count",
          "label_config_unchecked_count",
          "syncing_stats",
        ],
        [LabelConfigVersionRecord.type]: ["template_id"],
      },
      noCache: true,
    });
    dataset = datasetRes.data;
    modality = dataset.modality;

    if (!loaded) {
      const showModalityRes = await pluginsBackendDataSource.showModality(modality);
      shapes = showModalityRes.shapes;
      tagging = showModalityRes.tagging;
      modalityLabel = showModalityRes.label ?? "";
    }

    const templateId = dataset.label_config_version?.template_id ?? null;
    if (templateId != null) {
      // Annotators and reviewers can read the version their dataset points at but
      // not the template itself; fall back to a generic label when it is hidden.
      try {
        const templateRes = await labelConfigTemplateDataSource.get(String(templateId), { noCache: true });
        template = templateRes.data;
      } catch {
        template = null;
      }
    } else {
      template = null;
    }

    if (editor === "load") {
      controller.load(dataset.labeling_configuration);
      editorBaseVersionId = dataset.label_config_version_id;
      staleMessageShown = false;
    } else if (editor === "markSaved") {
      controller.markSaved(dataset.labeling_configuration);
      editorBaseVersionId = dataset.label_config_version_id;
      staleMessageShown = false;
    } else {
      // A "keep" refresh (counts-only, or the sheet closing) must not silently
      // swap the config under unsaved edits: compare the version the editor is
      // based on with the dataset's new version and decide what to do.
      const action = keepRefreshAction({
        editorBaseVersionId,
        nextVersionId: dataset.label_config_version_id,
        hasUnsavedChanges: controller.hasUnsavedChanges,
      });
      if (action === "load") {
        controller.load(dataset.labeling_configuration);
        editorBaseVersionId = dataset.label_config_version_id;
        staleMessageShown = false;
      } else if (action === "conflict") {
        // Keep the edits and the old base so the next save still conflicts; warn once.
        if (!staleMessageShown) {
          staleMessageShown = true;
          void showReloadMessage();
        }
      } else {
        staleMessageShown = false;
      }
    }
    loaded = true;

    // A refresh that moved the dataset to a different version must refresh an
    // already-loaded versions list (after Reload, a save/apply, or a sweep).
    if ((dataset.label_config_version_id ?? null) !== previousVersionId) refreshVersions();

    // A sweep may already be running (e.g. the page was opened mid-sweep): make
    // sure its end refreshes the counts too.
    if (dataset.syncing_stats) datasetStatsSync.start(refreshCounts);
  }

  async function reload(): Promise<void> {
    await fetchData();
  }

  /** Refresh the dataset's counts after a sweep ends, leaving the editor alone. */
  function refreshCounts(): void {
    void fetchData({ editor: "keep" });
  }

  /** Start polling the sweep, then reload the counts once it ends. */
  function startStatsSync(): void {
    datasetStatsSync.start(refreshCounts);
  }

  /**
   * Load the versions list for the current source, without `labeling_configuration`
   * (a version's config is fetched only when it is opened). The dataset's own
   * versions are counted with a count request, not by loading every version.
   */
  async function loadVersions(): Promise<void> {
    if (!dataset) return;
    const requestId = ++versionsRequestId;
    const source = currentSource;
    const templateId = dataset.label_config_version?.template_id ?? null;
    // The template source needs the template id; without it, don't fall back to
    // the dataset's own versions (the two sources are never mixed).
    if (source === "template" && templateId === null) return;
    versionsInFlightSource = source;
    versionsLoading = true;
    try {
      const res = await labelConfigVersionDataSource.list({
        fields: { [LabelConfigVersionRecord.type]: ["version", "created_at", "template_id", "dataset_id"] },
        filters: source === "template" ? { template_id: templateId } : { dataset_id: datasetId },
        sort: ["-version"],
        noCache: true,
      });
      // A newer request, or a source change while this one was in flight: ignore
      // the late response so a slow request can't show the wrong list.
      if (requestId !== versionsRequestId || source !== currentSource) return;
      versions = res.data;
      versionsSource = source;
      versionsLoaded = true;

      if (source === "template") {
        const countRes = await labelConfigVersionDataSource.list({
          fields: { [LabelConfigVersionRecord.type]: ["id"] },
          filters: { dataset_id: datasetId },
          pagination: { page: 1, itemsPerPage: 1 },
          count: true,
          noCache: true,
        });
        if (requestId !== versionsRequestId || source !== currentSource) return;
        ownVersionsCount = countRes.meta?.count ?? 0;
      } else {
        ownVersionsCount = 0;
      }
    } catch (error) {
      if (requestId !== versionsRequestId) return;
      showActionFailedToast(error);
    } finally {
      if (requestId === versionsRequestId) {
        versionsLoading = false;
        versionsInFlightSource = null;
      }
    }
  }

  /**
   * Reload the versions list after a mutation. A source change is handled by the
   * effect below, which reloads and switches the heading; this only refreshes a
   * list that already belongs to the current source.
   */
  function refreshVersions(): void {
    if (!versionsLoaded) return;
    if (versionsSource !== currentSource) return;
    // A list for this source is already loading: don't fire a duplicate request.
    if (versionsInFlightSource === currentSource) return;
    void loadVersions();
  }

  /** Fetch one version's config when it is opened in the read-only view. */
  async function loadVersionConfig(version: LabelConfigVersionRecord): Promise<IConfig | undefined> {
    const res = await labelConfigVersionDataSource.get(version.id, {
      fields: { [LabelConfigVersionRecord.type]: ["labeling_configuration"] },
      noCache: true,
    });
    return res.data.labeling_configuration;
  }

  // Load the versions list the first time the Versions tab is opened, and reload
  // it when the source changes while the tab is open. Same-source reloads after a
  // mutation go through refreshVersions().
  $effect(() => {
    const source = currentSource;
    if (activeTab !== "versions") return;
    untrack(() => {
      if (!versionsLoaded || versionsSource !== source) void loadVersions();
    });
  });

  /** A stale base / expected version: the page must reload to see the latest. */
  async function showReloadMessage(): Promise<void> {
    const choice = await showConfirmModal({
      title: "This page is out of date",
      description: "The version changed since this page was loaded. Reloading discards your unsaved edits.",
      confirmLabel: "Reload",
      destructive: false,
    });
    if (choice === ConfirmModalChoice.Confirm) await reload();
  }

  function showFixConfigFirst(error?: unknown): void {
    const errors = error ? invalidConfigErrors(error) : [];
    showToast.error({
      title: "Fix the config first",
      description: errors.length
        ? `This config fails the schema: ${errors.join("; ")}. Fix it and save before copying, applying or saving it as a template.`
        : "This config fails the schema. Fix it and save before copying, applying or saving it as a template.",
    });
  }

  async function saveLabelConfigChanges(): Promise<void> {
    if (!dataset) return;
    if (controller.hasVisibilityErrors) {
      showToast.error({
        title: "Fix visibility conditions",
        description: "Resolve all invalid property visibility conditions before saving.",
      });
      return;
    }

    saving = true;
    try {
      await labelConfigVersionDataSource.create(
        {
          attributes: {
            dataset_id: datasetId,
            base_version_id: editorBaseVersionId,
            labeling_configuration: controller.getCleanedConfig(),
          },
        },
        { showErrorToast: false },
      );

      await fetchData({ editor: "markSaved" });
      refreshVersions();
      $refetches.entries.list = new Date();
      clearCache(resourcePath(entryStatsBasePath, null, undefined));
      clearCache(resourcePath(entriesBasePath, null, undefined));
      startStatsSync();

      showToast.success({
        title: "Label configurations updated",
        description: "The changes have been saved.",
      });
    } catch (error) {
      if (isStaleError(error)) await showReloadMessage();
      else showActionFailedToast(error);
    } finally {
      saving = false;
    }
  }

  /**
   * Apply the template's current latest version to this dataset. The template is
   * re-read first, so a version saved after this page loaded is applied instead
   * of the stale one. `skipPrompt` is set by the offer-apply path, which has
   * already asked; the direct "Apply latest" button asks before discarding edits.
   */
  async function applyLatestVersion(skipPrompt: boolean): Promise<void> {
    if (!dataset || !template) return;

    if (!skipPrompt && controller.hasUnsavedChanges) {
      const choice = await showConfirmModal({
        title: "Unsaved changes",
        description: "Applying the latest version will discard your unsaved changes. Continue?",
        confirmLabel: "Discard and apply",
      });
      if (choice === ConfirmModalChoice.Cancel) return;
    }

    applying = true;
    try {
      const templateRes = await labelConfigTemplateDataSource.get(template.id, { noCache: true });
      const latestVersionId = templateRes.data.latest_version_id;
      if (!latestVersionId) {
        showToast.error({
          title: "No version to apply",
          description: "This template has no latest version to apply.",
        });
        return;
      }

      await labelConfigVersionDataSource.apply(latestVersionId, [
        { id: datasetId, expected_version_id: dataset.label_config_version_id },
      ]);
      await reload();
      refreshVersions();
      startStatsSync();
      showToast.success({ title: "Version applied", description: "This dataset now uses the latest version." });
    } catch (error) {
      if (isStaleError(error)) await showReloadMessage();
      else showActionFailedToast(error);
    } finally {
      applying = false;
    }
  }

  /** The "Apply latest" button: asks before discarding unsaved edits. */
  async function applyLatest(): Promise<void> {
    await applyLatestVersion(false);
  }

  /** Offer "apply latest" when a template save raced with another save. */
  async function offerApplyLatest(): Promise<void> {
    const choice = await showConfirmModal({
      title: "A newer template version exists",
      description:
        "Someone saved the template while you were editing. The newer version already contains your edits. Apply the latest version to this dataset?",
      confirmLabel: "Apply latest",
      destructive: false,
    });
    if (choice === ConfirmModalChoice.Confirm) await applyLatestVersion(true);
    else await reload();
  }

  /**
   * Update template: a template save (base = the version the page loaded), then
   * an apply of the returned version to this dataset (expected = the version the
   * page loaded).
   */
  async function updateTemplate(): Promise<void> {
    if (!dataset || !template) return;
    if (controller.hasVisibilityErrors) {
      showToast.error({
        title: "Fix visibility conditions",
        description: "Resolve all invalid property visibility conditions before saving.",
      });
      return;
    }

    updatingTemplate = true;
    const baseVersionId = editorBaseVersionId;
    try {
      let newVersionId: string;
      try {
        const versionRes = await labelConfigVersionDataSource.create(
          {
            attributes: {
              template_id: Number(template.id),
              base_version_id: baseVersionId,
              labeling_configuration: controller.getCleanedConfig(),
            },
          },
          { showErrorToast: false },
        );
        newVersionId = versionRes.data.id;
      } catch (error) {
        if (isStaleError(error)) await showReloadMessage();
        else {
          showActionFailedToast(error);
          await reload();
        }
        return;
      }

      try {
        await labelConfigVersionDataSource.apply(newVersionId, [{ id: datasetId, expected_version_id: baseVersionId }]);
        await reload();
        refreshVersions();
        startStatsSync();
        showToast.success({
          title: "Template updated",
          description: "The template and this dataset have been updated.",
        });
      } catch (error) {
        if (isNotLatestError(error)) await offerApplyLatest();
        else if (isStaleError(error)) await showReloadMessage();
        else {
          showActionFailedToast(error);
          await reload();
        }
      }
    } finally {
      updatingTemplate = false;
    }
  }

  /** Apply a template's latest version to this dataset (template menu). */
  async function applyTemplate(target: LabelConfigTemplateRecord): Promise<void> {
    if (!dataset || !target.latest_version_id) return;

    if (controller.hasUnsavedChanges) {
      const choice = await showConfirmModal({
        title: "Unsaved changes",
        description: "Applying a template will discard your unsaved changes. Continue?",
        confirmLabel: "Discard and apply",
      });
      if (choice === ConfirmModalChoice.Cancel) return;
    }

    applying = true;
    try {
      await labelConfigVersionDataSource.apply(target.latest_version_id, [
        { id: datasetId, expected_version_id: dataset.label_config_version_id },
      ]);
      await reload();
      refreshVersions();
      startStatsSync();
      showToast.success({ title: "Template applied", description: `This dataset now uses "${target.name}".` });
    } catch (error) {
      if (isStaleError(error)) await showReloadMessage();
      else if (isInvalidConfigError(error)) showFixConfigFirst(error);
      else showActionFailedToast(error);
    } finally {
      applying = false;
    }
  }

  /** Save as template: save any edits first, then open the naming modal. */
  async function openSaveAsTemplate(): Promise<void> {
    if (controller.hasUnsavedChanges) {
      await saveLabelConfigChanges();
      if (controller.hasUnsavedChanges) return; // save failed, keep the page as is
    }
    saveAsTemplateOpen = true;
  }

  function leaveTo(url: URL): void {
    bypassNavigationGuard = true;
    // destination captured from SvelteKit's own beforeNavigate event, not a static route pattern.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- url is already a resolved
    goto(url).finally(() => {
      bypassNavigationGuard = false;
    });
  }

  async function confirmUnsavedChanges(url: URL): Promise<void> {
    const choice = await showConfirmModal({
      title: "Unsaved changes",
      description: "You have unsaved changes. Do you want to save them before leaving the page?",
      actions: [
        { id: UnsavedChangesChoice.Discard, label: "Don't Save", variant: "outline" },
        {
          id: UnsavedChangesChoice.Save,
          label: "Save",
          pendingLabel: "Saving",
          run: async () => {
            await saveLabelConfigChanges();
            // Save failed: keep the prompt up so the user can retry or leave without saving.
            if (controller.hasUnsavedChanges) return confirmModalResult.KeepOpen;
          },
        },
      ],
    });
    if (choice === ConfirmModalChoice.Cancel) return;

    // Navigating inside `run` would run while the modal is still open.
    leaveTo(url);
  }

  // In-app navigation (e.g. clicking to another dataset): cancel and ask before leaving.
  beforeNavigate((navigation) => {
    if (bypassNavigationGuard || !loaded || !controller.hasUnsavedChanges || !navigation.to) return;
    // Already asking. The overlay blocks clicks but not the browser's Back button, so this
    // guard is re-entrant; showConfirmModal() throws if called while a modal is open.
    if (isConfirmModalActive()) return;
    navigation.cancel();
    void confirmUnsavedChanges(navigation.to.url);
  });

  // Tab close / refresh / external navigation: browsers only allow their own generic prompt.
  function handleBeforeUnload(event: BeforeUnloadEvent) {
    if (!loaded || !controller.hasUnsavedChanges) return;
    event.preventDefault();
  }

  onMount(() => {
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  });
</script>

{#await fetchData()}
  <PageLoading />
{:then _}
  <PageHeader title="Label">
    {#snippet slotTitle()}
      <div class="flex flex-wrap items-center gap-2">
        <LabelConfigTemplateDropdownMenu
          {modality}
          organizationId={project.organization_id}
          onApplyTemplate={applyTemplate}
          onSheetClosed={async () => {
            await fetchData({ editor: "keep" });
            refreshVersions();
          }}
        />

        {#if dataset}
          {@const version = versionParts(dataset, template?.name ?? null)}
          <Badge variant="outline" title={versionLabel(dataset, template?.name ?? null)}>{version.kind}</Badge>

          {#if version.name}
            <Badge variant="outline" class="max-w-64" title={version.name}>
              <span class="min-w-0 truncate">{version.name}</span>
            </Badge>
          {/if}

          {#if version.number != null}
            <Badge variant="outline">v{version.number}</Badge>
          {/if}

          {#if annotationsWithErrorsCount > 0}
            <Tooltips align="center">
              {#snippet trigger()}
                <Badge variant="destructive">
                  <TriangleAlertIcon />
                  {annotationsWithErrorsLabel(annotationsWithErrorsCount)}
                </Badge>
              {/snippet}

              {#snippet content()}
                <p class="max-w-xs">
                  These annotations don't match the label configuration in use. Each annotation is counted once, even if
                  it has several errors.
                </p>
              {/snippet}
            </Tooltips>
          {/if}
        {/if}
      </div>
    {/snippet}

    {#snippet actions()}
      <Can action="update" resource="dataset:datasets" {projectId} minRole="project_owner">
        <Tooltips class="ml-auto" align="center">
          {#snippet trigger()}
            <Button
              loading={saving}
              loadingLabel="Saving"
              disabled={!controller.hasUnsavedChanges || controller.hasVisibilityErrors}
              onclick={saveLabelConfigChanges}
            >
              <SaveIcon />
              {controller.hasUnsavedChanges ? "Save Changes" : "Saved"}
            </Button>
          {/snippet}

          {#snippet content()}Save dataset config and apply{/snippet}
        </Tooltips>
      </Can>

      <Can action="update" resource="dataset:label_config_templates" scopes={["as_org_owner", "as_user"]}>
        {#if canUpdateTemplate}
          <Tooltips align="center">
            {#snippet trigger()}
              <Button
                variant="outline"
                loading={updatingTemplate}
                loadingLabel="Updating"
                disabled={!controller.hasUnsavedChanges || controller.hasVisibilityErrors}
                onclick={updateTemplate}
              >
                Update template
              </Button>
            {/snippet}

            {#snippet content()}Update template and apply to dataset{/snippet}
          </Tooltips>
        {/if}

        <Tooltips align="center">
          {#snippet trigger()}
            <Button variant="outline" disabled={configInvalid} onclick={openSaveAsTemplate}>Save as template</Button>
          {/snippet}

          {#snippet content()}Save as new template and apply{/snippet}
        </Tooltips>
      </Can>
    {/snippet}
  </PageHeader>

  <div class="flex flex-col gap-2">
    {#if dataset?.label_config_newer_version_available}
      <Alert>
        <TriangleAlertIcon />
        <AlertTitle>A newer version is available</AlertTitle>
        <AlertDescription>
          <div class="flex items-center gap-2">
            <span>This dataset is behind its template's latest version.</span>
            <Button size="sm" loading={applying} loadingLabel="Applying" onclick={applyLatest}>Apply latest</Button>
          </div>
        </AlertDescription>
      </Alert>
    {/if}

    {#if configInvalid && dataset}
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>This config fails the schema</AlertTitle>
        <AlertDescription>
          <ul class="list-disc pl-4">
            {#each dataset.label_config_schema_errors as error (error)}
              <li>{error}</li>
            {/each}
          </ul>
          Fix the config and save before copying, applying or saving it as a template.
        </AlertDescription>
      </Alert>
    {/if}
  </div>

  <Tabs bind:value={activeTab} class="gap-4">
    <TabsList class="w-fit">
      <TabsTrigger value="configuration">Configuration</TabsTrigger>
      <TabsTrigger value="versions">Versions</TabsTrigger>
    </TabsList>

    <TabsContent value="configuration">
      <LabelConfigEditor
        {modality}
        {shapes}
        {tagging}
        {modalityLabel}
        {controller}
        {permission}
        {datasetId}
        applyToDatasetsVersionId={canApplyToDatasets ? (dataset?.label_config_version_id ?? null) : null}
        applyToDatasetsTemplateId={template?.id ?? null}
      />
    </TabsContent>

    <TabsContent value="versions">
      {#if versionsLoading && !versionsLoaded}
        <ResponseBlock icon={GalleryVerticalEndIcon} title="Loading versions" description="Fetching the versions…" />
      {:else}
        {#key versionsSource}
          <LabelConfigVersionsPanel
            {versions}
            {modality}
            {shapes}
            {tagging}
            {modalityLabel}
            {permission}
            inUseVersionId={dataset?.label_config_version_id ?? null}
            defaultVersionId={dataset?.label_config_version_id ?? null}
            active={activeTab === "versions"}
            heading={versionsHeading}
            note={versionsNote}
            loadConfig={loadVersionConfig}
            emptyTitle="No versions"
            emptyDescription="There are no versions to show."
          />
        {/key}
      {/if}
    </TabsContent>
  </Tabs>

  <LabelConfigTemplateSaveModal
    title="Save as template"
    action="create"
    sourceDatasetId={datasetId}
    baseVersionId={dataset?.label_config_version_id}
    bind:open={saveAsTemplateOpen}
    onSaved={async () => {
      await reload();
      refreshVersions();
      startStatsSync();
    }}
  />
{/await}

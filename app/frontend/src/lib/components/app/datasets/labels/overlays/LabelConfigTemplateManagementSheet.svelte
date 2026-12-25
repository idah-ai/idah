<script lang="ts">
  import {
    ArchiveIcon,
    ArchiveRestoreIcon,
    ArrowDownIcon,
    GalleryVerticalEndIcon,
    PlusIcon,
    SaveIcon,
  } from "@lucide/svelte";
  import { format } from "date-fns";

  import * as Sheet from "$lib/components/ui/sheet";
  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import DatasetModalityBadge from "@/components/app/datasets/badges/DatasetModalityBadge.svelte";
  import LabelConfigEditor from "@/components/app/datasets/labels/label-config-editor.svelte";
  import ApplyToDatasetsModal from "@/components/app/datasets/labels/overlays/apply-to-datasets-modal.svelte";
  import LabelConfigTemplateSaveModal from "@/components/app/datasets/labels/overlays/LabelConfigTemplateSaveModal.svelte";
  import EditableTextField from "@/components/app/forms/fields/editable-text/EditableTextField.svelte";
  import SingleSelectDatasourceField from "@/components/app/forms/fields/select/single/single-select-datasource-field.svelte";
  import Tooltips from "@/components/app/tooltips/tooltips.svelte";
  import Badge from "@/components/ui/badge/badge.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import Label from "@/components/ui/label/label.svelte";
  import Switch from "@/components/ui/switch/switch.svelte";
  import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
  import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

  import { cn } from "@/utils";

  import { LabelConfigController } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import { showConfirmModal } from "@/components/app/overlays/modals/confirm-modal.service.svelte";
  import { confirmModalResult } from "@/components/app/overlays/modals/confirm-modal.types";
  import { showToast } from "@/components/ui/toast/index.svelte";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import {
    labelConfigTemplateDataSource,
    LabelConfigTemplateRecord,
  } from "@/data/model/dataset/label-config-template/record";
  import {
    labelConfigVersionDataSource,
    LabelConfigVersionRecord,
  } from "@/data/model/dataset/label-config-version/record";
  import { pluginsBackendDataSource } from "@/data/model/setting/plugin/record";
  import { showActionFailedToast } from "@/utils/error/error.toasts";
  import { refetches } from "@/utils/refetch";

  import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { Resource, Scope } from "@/security/types";

  interface Props {
    open: boolean;
    /** Dataset modality used to scope the template picker to matching templates. */
    datasetModality: string;
    organizationId: number | string;
    /** Called after a mutation, so the host (the template menu) reloads its list. */
    onMutated?: () => void;
    /** Called when the sheet closes, so the host can refresh its own data. */
    onClosed?: () => void;
  }
  let { open = $bindable(), datasetModality, organizationId, onMutated, onClosed }: Props = $props();

  const resource: Resource = "dataset:label_config_templates";
  const permission: { resource: Resource; scopes: Scope[] } = {
    resource,
    scopes: ["as_org_owner", "as_user"],
  };

  const controller = new LabelConfigController();
  let selectedTemplateId = $state<string | null>(null);
  let selectedTemplateName = $state<string>("");
  let selectedTemplate = $state<LabelConfigTemplateRecord | null>(null);
  let modality = $state("");
  let shapes = $state<ModalityShapes>({});
  let tagging = $state<ModalityTagging>({});
  let modalityLabel = $state("");
  let saving = $state(false);
  let applying = $state(false);
  let loaded = $state(false);
  let templates = $state<LabelConfigTemplateRecord[]>([]);
  let createModalOpen = $state(false);
  let applyToDatasetsOpen = $state(false);
  let showArchived = $state(false);
  // The selected tab in the editor area, and the version shown in the read-only view.
  let activeTab = $state("configuration");
  let selectedVersionId = $state<string | null>(null);
  // A separate controller for the read-only version view, so viewing an old
  // version never changes, resets or marks the config being edited.
  const versionController = new LabelConfigController();
  // The datasets on the template's older versions, to preselect in the apply modal.
  let datasetsOnOlderVersions = $state<DatasetRecord[]>([]);

  const isSelected = $derived(selectedTemplateId !== null);
  const templatesIsEmpty = $derived(templates.length === 0);
  const versions = $derived<LabelConfigVersionRecord[]>(
    [...(selectedTemplate?.versions ?? [])].sort((a, b) => b.version - a.version),
  );
  const latestVersion = $derived(versions[0] ?? null);
  const latestInvalid = $derived((selectedTemplate?.label_config_schema_errors?.length ?? 0) > 0);
  const archived = $derived(selectedTemplate?.archived ?? false);
  const selectedVersion = $derived(versions.find((version) => version.id === selectedVersionId) ?? null);

  /** Show a version in the read-only view. Loaded on demand so the effect that
   *  would otherwise run on every `versions` change can't loop. */
  function selectVersion(id: string) {
    selectedVersionId = id;
    versionController.load(versions.find((version) => version.id === id)?.labeling_configuration);
  }

  // Notify the host when the sheet closes so it can refresh (e.g. the dataset
  // page re-reads the dataset and shows the "newer version" alert).
  let wasOpen = false;
  $effect(() => {
    if (wasOpen && !open) onClosed?.();
    wasOpen = open;
  });

  async function loadTemplates() {
    try {
      const res = await labelConfigTemplateDataSource.list({
        fields: { [LabelConfigTemplateRecord.type]: ["name", "latest_version"] },
        filters: {
          modality: datasetModality,
          organization_id: organizationId,
          ...(showArchived ? { archived: true } : {}),
        },
        noCache: true,
      });
      templates = res.data;
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  async function refreshSheetData() {
    await loadTemplates();
    onMutated?.();
    if (selectedTemplateId) await loadTemplate(selectedTemplateId);
  }

  /** The datasets on the template that are behind its latest version, to preselect in the apply modal. */
  async function loadDatasetsOnOlderVersions(templateId: string) {
    const res = await datasetsBackendDataSource.list({
      fields: {
        [DatasetRecord.type]: ["id", "name", "label_config_version_id", "label_config_newer_version_available"],
      },
      filters: { label_config_template_id: templateId },
      sort: ["name"],
      noCache: true,
    });
    datasetsOnOlderVersions = res.data.filter((dataset) => dataset.label_config_newer_version_available);
  }

  async function loadTemplate(id: string | number | null) {
    const nextId = id === null ? null : String(id);
    // Switching template resets the editor area; a same-template reload (save,
    // archive) keeps the current tab and selected version.
    if (nextId !== selectedTemplateId) {
      activeTab = "configuration";
      selectedVersionId = null;
    }
    selectedTemplateId = nextId;
    loaded = false;
    if (selectedTemplateId === null) return;

    try {
      const res = await labelConfigTemplateDataSource.get(selectedTemplateId, {
        included: ["versions"],
        noCache: true,
      });
      selectedTemplate = res.data;
      selectedTemplateName = res.data.name;
      controller.load(res.data.labeling_configuration);
      modality = res.data.modality;
      if (modality) {
        const showModalityRes = await pluginsBackendDataSource.showModality(modality);
        shapes = showModalityRes.shapes;
        tagging = showModalityRes.tagging;
        modalityLabel = showModalityRes.label ?? "";
      } else {
        shapes = {};
        tagging = {};
        modalityLabel = "";
      }
      await loadDatasetsOnOlderVersions(selectedTemplateId);
      loaded = true;
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  async function saveChanges() {
    if (!selectedTemplateId || !latestVersion) return;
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
            template_id: Number(selectedTemplateId),
            base_version_id: latestVersion.id,
            labeling_configuration: controller.getCleanedConfig(),
          },
        },
        { showErrorToast: false },
      );
      $refetches.labelConfigTemplates.list = new Date();
      showToast.success({ title: "Template updated", description: "A new version has been saved." });
      await loadTemplate(selectedTemplateId);
    } catch (error) {
      showActionFailedToast(error);
    } finally {
      saving = false;
    }
  }

  async function renameTemplate(newName: string) {
    if (!selectedTemplateId) return;
    try {
      await labelConfigTemplateDataSource.update(selectedTemplateId, {
        attributes: { name: newName },
      });
      selectedTemplateName = newName;
      $refetches.labelConfigTemplates.list = new Date();
      showToast.success({ title: "Template renamed" });
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  async function archiveTemplate() {
    if (!selectedTemplateId) return;
    const templateId = selectedTemplateId;

    await showConfirmModal({
      title: "Archive Template",
      description: `Are you sure you want to archive this template "${selectedTemplateName}"? Datasets on it keep working; it can be unarchived.`,
      confirmLabel: "Yes, Archive",
      onConfirm: async () => {
        try {
          await labelConfigTemplateDataSource.delete(templateId);
          $refetches.labelConfigTemplates.list = new Date();
          showToast.success({ title: "Template archived" });
          await loadTemplate(templateId);
        } catch (error) {
          showActionFailedToast(error);
          return confirmModalResult.KeepOpen;
        }
      },
    });
  }

  async function unarchiveTemplate() {
    if (!selectedTemplateId) return;
    try {
      await labelConfigTemplateDataSource.unarchive(selectedTemplateId);
      $refetches.labelConfigTemplates.list = new Date();
      showToast.success({ title: "Template unarchived" });
      await loadTemplate(selectedTemplateId);
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  /** Move datasets onto the latest version: pick targets, those on older versions preselected. */
  function applyLatest() {
    if (!latestVersion || latestInvalid) return;
    applyToDatasetsOpen = true;
  }
</script>

{#snippet SingleSelectTemplateField()}
  <SingleSelectDatasourceField
    name="{resource}.id"
    class="max-w-64"
    displayKey="name"
    searchable
    searchKeyWithOperation="name__match"
    placeholder="Select label template"
    searchPlaceholder="Search a template"
    valueKey="id"
    dataSource={labelConfigTemplateDataSource}
    listOptions={{
      sort: ["name", "created_at"],
      filters: { modality: datasetModality, ...(showArchived ? { archived: true } : {}) },
    }}
    value={selectedTemplateId}
    onSelected={loadTemplate}
  />
{/snippet}

<Sheet.Root bind:open>
  <Sheet.Content class="max-w-[85vw] min-w-[85vw]">
    <Sheet.Header class="flex-row items-center gap-4 pr-12">
      {#key `${$refetches.labelConfigTemplates.list}-${showArchived}`}
        {@render SingleSelectTemplateField()}
      {/key}

      <DatasetModalityBadge modality={datasetModality} />

      <div class="flex items-center gap-2">
        <Switch id="show-archived" checked={showArchived} onCheckedChange={(checked) => (showArchived = checked)} />
        <Label for="show-archived">Show archived</Label>
      </div>

      <Button class="ml-auto" variant="outline" onclick={() => (createModalOpen = true)}>
        <PlusIcon />
        New Template
      </Button>
    </Sheet.Header>

    {#key $refetches.labelConfigTemplates.list}
      {#await refreshSheetData() then}
        <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
          {#if isSelected && loaded && selectedTemplate}
            <section class="flex items-center gap-4">
              <EditableTextField
                inputClass="min-w-80"
                value={selectedTemplateName}
                onSave={renameTemplate}
                placeholder="Untitled"
              />

              {#if latestVersion}
                <Badge variant="outline">v{latestVersion.version}</Badge>
              {/if}

              {#if archived}
                <Badge variant="secondary">Archived</Badge>
              {/if}

              <div class="ml-auto flex items-center gap-2">
                {#if archived}
                  <Button variant="outline" onclick={unarchiveTemplate}>
                    <ArchiveRestoreIcon />
                    Unarchive
                  </Button>
                {:else}
                  <Button variant="destructive-outline" onclick={archiveTemplate}>
                    <ArchiveIcon />
                    Archive
                  </Button>
                {/if}

                <Tooltips align="center">
                  {#snippet trigger()}
                    <Button
                      variant="outline"
                      loading={saving}
                      loadingLabel="Saving"
                      disabled={!loaded || !controller.hasUnsavedChanges || controller.hasVisibilityErrors}
                      onclick={saveChanges}
                    >
                      <SaveIcon />
                      {controller.hasUnsavedChanges ? "Save Changes" : "Saved"}
                    </Button>
                  {/snippet}

                  {#snippet content()}Update template{/snippet}
                </Tooltips>

                <Tooltips align="center">
                  {#snippet trigger()}
                    <Button
                      disabled={!loaded || latestInvalid || archived}
                      loading={applying}
                      loadingLabel="Applying"
                      onclick={applyLatest}
                    >
                      <ArrowDownIcon />
                      Apply Latest to Datasets
                    </Button>
                  {/snippet}

                  {#snippet content()}Apply this template's latest version to datasets on it{/snippet}
                </Tooltips>
              </div>
            </section>

            {#if latestInvalid}
              <Alert variant="destructive">
                <AlertTitle>This template's latest version fails the schema</AlertTitle>
                <AlertDescription>
                  <ul class="list-disc pl-4">
                    {#each selectedTemplate.label_config_schema_errors as error (error)}
                      <li>{error}</li>
                    {/each}
                  </ul>
                  Fix the config and save a new version before applying it.
                </AlertDescription>
              </Alert>
            {/if}

            <Tabs bind:value={activeTab} class="flex h-full min-h-0 flex-col gap-4">
              <TabsList class="w-fit">
                <TabsTrigger value="configuration">Configuration</TabsTrigger>
                <TabsTrigger value="versions">Versions</TabsTrigger>
              </TabsList>

              <TabsContent value="configuration" class="min-h-0 flex-1">
                <LabelConfigEditor {modality} {shapes} {tagging} {modalityLabel} {controller} {permission} />
              </TabsContent>

              <TabsContent value="versions" class="flex min-h-0 flex-1 gap-4">
                <div class="flex w-48 shrink-0 flex-col gap-1 overflow-y-auto">
                  {#each versions as version (version.id)}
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
                        {#if version.id === latestVersion?.id}
                          <Badge variant="secondary" class="ml-auto">Latest</Badge>
                        {/if}
                      </span>
                      <span class="text-muted-foreground text-xs">
                        {format(new Date(version.created_at), "MMM d, yyyy")}
                      </span>
                    </button>
                  {/each}
                </div>

                <div class="min-w-0 flex-1">
                  {#if selectedVersion}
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
              </TabsContent>
            </Tabs>
          {:else}
            <div class="flex h-full items-center justify-center">
              <ResponseBlock
                icon={GalleryVerticalEndIcon}
                title={templatesIsEmpty ? "No Templates Yet" : "No Template Selected"}
                description={templatesIsEmpty
                  ? "You haven't created any label config templates. Build a configuration, then use “Save as a template” to reuse it across datasets."
                  : "Select a label configuration template to view, edit, or apply it."}
              >
                {#snippet actions()}
                  {#if !templatesIsEmpty}
                    {#key $refetches.labelConfigTemplates.list}
                      {@render SingleSelectTemplateField()}
                    {/key}
                  {/if}
                {/snippet}
              </ResponseBlock>
            </div>
          {/if}
        </div>
      {/await}
    {/key}
  </Sheet.Content>
</Sheet.Root>

<LabelConfigTemplateSaveModal
  title="Template"
  action="create"
  config={{}}
  modality={datasetModality}
  {organizationId}
  bind:open={createModalOpen}
  onSaved={async (template) => {
    $refetches.labelConfigTemplates.list = new Date();
    await loadTemplates();
    await loadTemplate(template.id);
  }}
/>

{#if latestVersion && selectedTemplate}
  <ApplyToDatasetsModal
    action="create"
    versionId={latestVersion.id}
    modality={selectedTemplate.modality}
    preselected={datasetsOnOlderVersions}
    templateId={selectedTemplateId ?? undefined}
    bind:open={applyToDatasetsOpen}
    onApplied={async () => {
      await loadTemplate(selectedTemplateId);
      onMutated?.();
    }}
  />
{/if}

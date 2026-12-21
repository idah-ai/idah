<script lang="ts">
  import {
    ArchiveIcon,
    ArchiveRestoreIcon,
    ArrowDownIcon,
    GalleryVerticalEndIcon,
    PlusIcon,
    SaveIcon,
  } from "@lucide/svelte";

  import * as Sheet from "$lib/components/ui/sheet";
  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import DatasetModalityBadge from "@/components/app/datasets/badges/DatasetModalityBadge.svelte";
  import LabelConfigEditor from "@/components/app/datasets/labels/label-config-editor.svelte";
  import LabelConfigTemplateSaveModal from "@/components/app/datasets/labels/overlays/LabelConfigTemplateSaveModal.svelte";
  import EditableTextField from "@/components/app/forms/fields/editable-text/EditableTextField.svelte";
  import SingleSelectDatasourceField from "@/components/app/forms/fields/select/single/single-select-datasource-field.svelte";
  import Badge from "@/components/ui/badge/badge.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import Label from "@/components/ui/label/label.svelte";
  import Switch from "@/components/ui/switch/switch.svelte";
  import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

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
  import { AccountRecord, accountsBackendDataSource } from "@/data/model/iam/accounts/record";
  import { showActionFailedToast } from "@/utils/error/error.toasts";
  import { refetches } from "@/utils/refetch";

  import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { IConfig } from "@/plugin/v2/types";
  import type { Resource, Scope } from "@/security/types";

  interface Props {
    open: boolean;
    /** Dataset modality used to scope the template picker to matching templates. */
    datasetModality: string;
    organizationId: number | string;
    onMutated?: (templates: LabelConfigTemplateRecord[]) => void;
  }
  let { open = $bindable(), datasetModality, organizationId, onMutated }: Props = $props();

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
  let showArchived = $state(false);
  // The datasets on each version, keyed by version id.
  let datasetsByVersion = $state<Record<string, DatasetRecord[]>>({});
  // The author name of each version, keyed by account id.
  let authors = $state<Record<string, string>>({});

  const isSelected = $derived(selectedTemplateId !== null);
  const templatesIsEmpty = $derived(templates.length === 0);
  const versions = $derived<LabelConfigVersionRecord[]>(
    [...(selectedTemplate?.versions ?? [])].sort((a, b) => b.version - a.version),
  );
  const latestVersion = $derived(versions[0] ?? null);
  const latestInvalid = $derived((selectedTemplate?.label_config_schema_errors?.length ?? 0) > 0);
  const archived = $derived(selectedTemplate?.archived ?? false);

  /** Templates carry no modality field; derive it from the config keys
   *  ("{modality}:{shapeKey}"), ignoring the special "entry:*" keys. */
  function deriveModality(config: IConfig): string {
    const key = Object.keys(config).find((k) => !k.startsWith("entry:"));
    return key ? key.split(":")[0] : "";
  }

  async function loadTemplates() {
    try {
      const res = await labelConfigTemplateDataSource.list({
        fields: { [LabelConfigTemplateRecord.type]: ["name", "latest_version"] },
        filters: { modality: datasetModality, ...(showArchived ? { archived: true } : {}) },
      });
      templates = res.data;
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  async function refreshSheetData() {
    await loadTemplates();
    onMutated?.(templates);
    if (selectedTemplateId) await loadTemplate(selectedTemplateId);
  }

  /** The datasets pointing at each of the template's versions. */
  async function loadDatasetsForVersions(templateVersions: LabelConfigVersionRecord[]) {
    const entries = await Promise.all(
      templateVersions.map(async (version) => {
        const res = await datasetsBackendDataSource.list({
          fields: {
            [DatasetRecord.type]: ["id", "name", "label_config_version_id", "label_config_newer_version_available"],
          },
          filters: { label_config_version_id: version.id },
          sort: ["name"],
          noCache: true,
        });
        return [version.id, res.data] as const;
      }),
    );
    datasetsByVersion = Object.fromEntries(entries);
  }

  /** The author name of each version's creator. */
  async function loadAuthors(templateVersions: LabelConfigVersionRecord[]) {
    const ids = [...new Set(templateVersions.map((version) => version.created_by_id).filter((id) => id != null))];
    if (ids.length === 0) {
      authors = {};
      return;
    }
    const res = await accountsBackendDataSource.list({
      fields: { [AccountRecord.type]: ["name", "email"] },
      filters: { id__in: ids },
      noCache: true,
    });
    authors = Object.fromEntries(res.data.map((account) => [account.id, account.name || account.email]));
  }

  async function loadTemplate(id: string | number | null) {
    selectedTemplateId = id === null ? null : String(id);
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
      modality = deriveModality(res.data.labeling_configuration);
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
      await loadDatasetsForVersions(res.data.versions ?? []);
      await loadAuthors(res.data.versions ?? []);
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

  /** Move every dataset on an older version onto the latest one. */
  async function applyLatest() {
    if (!latestVersion || latestInvalid) return;

    const targets = versions
      .filter((version) => version.id !== latestVersion.id)
      .flatMap((version) =>
        (datasetsByVersion[version.id] ?? []).map((dataset) => ({
          id: dataset.id,
          expected_version_id: version.id,
        })),
      );

    if (targets.length === 0) {
      showToast.info({ title: "Nothing to apply", description: "Every dataset is already on the latest version." });
      return;
    }

    applying = true;
    try {
      await labelConfigVersionDataSource.apply(latestVersion.id, targets);
      showToast.success({ title: "Version applied", description: "The datasets now use the latest version." });
      await loadTemplate(selectedTemplateId);
    } catch (error) {
      showActionFailedToast(error);
    } finally {
      applying = false;
    }
  }

  function formatDate(value: Date | string | null): string {
    if (!value) return "";
    return new Date(value).toLocaleString();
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
    <Sheet.Header class="flex-row items-center gap-4">
      {#key `${$refetches.labelConfigTemplates.list}-${showArchived}`}
        {@render SingleSelectTemplateField()}
      {/key}

      <div class="flex items-center gap-2">
        <Switch id="show-archived" checked={showArchived} onCheckedChange={(checked) => (showArchived = checked)} />
        <Label for="show-archived">Show archived</Label>
      </div>

      <DatasetModalityBadge modality={datasetModality} />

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

                <Button
                  disabled={!loaded || latestInvalid || archived}
                  loading={applying}
                  loadingLabel="Applying"
                  onclick={applyLatest}
                >
                  <ArrowDownIcon />
                  Apply Latest to Datasets
                </Button>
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

            <section class="flex flex-col gap-2">
              <h3 class="text-sm font-semibold">Versions</h3>
              {#each versions as version (version.id)}
                <div class="rounded-md border p-3">
                  <div class="flex items-center gap-2">
                    <span class="font-medium">v{version.version}</span>
                    {#if version.id === latestVersion?.id}
                      <Badge variant="secondary">Latest</Badge>
                    {/if}
                    <span class="text-muted-foreground text-xs">{formatDate(version.created_at)}</span>
                    {#if version.created_by_id != null && authors[String(version.created_by_id)]}
                      <span class="text-muted-foreground text-xs">· {authors[String(version.created_by_id)]}</span>
                    {/if}
                  </div>

                  <div class="mt-2 flex flex-wrap items-center gap-1">
                    {#if (datasetsByVersion[version.id] ?? []).length === 0}
                      <span class="text-muted-foreground text-xs">No datasets on this version.</span>
                    {:else}
                      {#each datasetsByVersion[version.id] ?? [] as dataset (dataset.id)}
                        <Badge variant="outline">
                          {dataset.name}
                          {#if version.id !== latestVersion?.id}
                            <span class="text-muted-foreground ml-1">behind</span>
                          {/if}
                        </Badge>
                      {/each}
                    {/if}
                  </div>
                </div>
              {/each}
            </section>

            <section class="h-full">
              <LabelConfigEditor {modality} {shapes} {tagging} {modalityLabel} {controller} {permission} />
            </section>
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

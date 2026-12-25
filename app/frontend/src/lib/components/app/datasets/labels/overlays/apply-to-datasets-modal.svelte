<script lang="ts">
  import { page } from "$app/state";

  import MultipleSelectDatasourceField from "@/components/app/forms/fields/select/multiple/multiple-select-datasource-field.svelte";
  import FormModal from "@/components/app/overlays/modals/form-modal.svelte";
  import Badge from "@/components/ui/badge/badge.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import DialogTitle from "@/components/ui/dialog/dialog-title.svelte";
  import Label from "@/components/ui/label/label.svelte";
  import Switch from "@/components/ui/switch/switch.svelte";

  import { showToast } from "@/components/ui/toast/index.svelte";
  import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import { labelConfigVersionDataSource, type ApplyTarget } from "@/data/model/dataset/label-config-version/record";
  import { showActionFailedToast } from "@/utils/error/error.toasts";

  import type { FormModalBaseProps } from "@/components/app/overlays/modals/form-modal.types";
  import type { Resource } from "@/security/types";

  // Props
  interface Props extends FormModalBaseProps {
    /** The version to move the selected datasets onto (the current dataset's version). */
    versionId: string;
    modality: string;
    /** Current dataset id, excluded from the target list. */
    datasetId?: string;
    /** Datasets to preselect when the modal opens (e.g. those on an older version). */
    preselected?: DatasetRecord[];
    /**
     * The template this version belongs to. When set, the "select all" shortcut
     * targets the datasets already on that template instead of every dataset of
     * the project.
     */
    templateId?: string | number;
    /** Called after a successful apply, so the host can reload its data. */
    onApplied?: () => void | Promise<void>;
  }
  let {
    action,
    open = $bindable(),
    title,
    versionId,
    modality,
    datasetId,
    preselected,
    templateId,
    onApplied,
  }: Props = $props();

  // Variables
  const resource: Resource = "dataset:datasets";
  const maxShownSelection: number = 2;

  let projectId = $derived(page.params.projectId as string);
  let submitting = $state(false);
  let selectedDatasets = $state<Array<string>>([]);
  // The selected datasets' records, so each apply carries the version it was shown on.
  let selectedRecords = $state<Array<DatasetRecord>>([]);
  let selectAll = $state(false);

  // "Select all" only makes sense when we know which template the datasets are on.
  const canSelectAllOnTemplate = $derived(templateId != null);

  // Seed the selection when the modal opens, once per open.
  let seededForOpen = $state(false);
  $effect(() => {
    if (!open) {
      seededForOpen = false;
      return;
    }
    if (seededForOpen) return;
    seededForOpen = true;
    if (preselected && preselected.length > 0) {
      selectedDatasets = preselected.map((dataset) => dataset.id);
      selectedRecords = [...preselected];
    }
  });

  // Functions
  function closeThisModal(): void {
    open = false;
  }

  function resetForm(): void {
    selectedDatasets = [];
    selectedRecords = [];
    selectAll = false;
    submitting = false;
  }

  async function submit(): Promise<void> {
    submitting = true;

    try {
      let targets: ApplyTarget[];

      if (selectAll) {
        const allDatasetsRes = await datasetsBackendDataSource.list({
          fields: {
            [DatasetRecord.type]: ["id", "name", "label_config_version_id"],
          },
          filters: {
            project_id: projectId,
            modality,
            ...(templateId != null ? { label_config_template_id: templateId } : {}),
          },
          sort: ["created_at"],
          noCache: true,
        });
        targets = allDatasetsRes.data
          .filter((dataset) => dataset.id !== datasetId)
          .map((dataset) => ({ id: dataset.id, expected_version_id: dataset.label_config_version_id }));
      } else {
        targets = selectedRecords.map((dataset) => ({
          id: dataset.id,
          expected_version_id: dataset.label_config_version_id,
        }));
      }

      if (targets.length === 0) {
        submitting = false;
        return;
      }

      await labelConfigVersionDataSource.apply(versionId, targets);

      closeThisModal();
      showToast.success({
        title: "Version applied",
        description: "The selected datasets now use this version.",
      });
      await onApplied?.();
    } catch (error) {
      submitting = false;
      showActionFailedToast(error);
    }
  }
</script>

<FormModal
  {action}
  {title}
  description="This will move the selected datasets onto this version"
  loading={submitting}
  onCancel={resetForm}
  onConfirm={submit}
  bind:open
>
  {#snippet modalTitle()}
    <DialogTitle>Apply this version to</DialogTitle>
  {/snippet}

  <div class="flex flex-col gap-2">
    {#if canSelectAllOnTemplate}
      <div class="flex items-center gap-2">
        <Switch id="{resource}/all" checked={selectAll} onCheckedChange={(checked) => (selectAll = checked)} />
        <Label for="{resource}/all">Select all datasets on this template</Label>
      </div>
    {/if}

    {#if !selectAll}
      <MultipleSelectDatasourceField
        name="{resource}/label_config_version"
        values={selectedDatasets}
        hiddenChoices={datasetId ? [datasetId] : []}
        dataSource={datasetsBackendDataSource}
        listOptions={{
          filters: {
            project_id: projectId,
            modality,
          },
          fields: {
            [DatasetRecord.type]: ["id", "name", "label_config_version_id"],
          },
          sort: ["name"],
        }}
        placeholder="Select datasets"
        searchable
        searchKeyWithOperation="name__match"
        searchPlaceholder="Search datasets by name"
        displayKey="name"
        clearable
        onSelected={(selectedChoice) => {
          selectedDatasets = selectedChoice.map((choice) => String(choice.value));
          selectedRecords = selectedChoice.map((choice) => choice.data as DatasetRecord).filter(Boolean);
        }}
      >
        {#snippet slotTriggerValues({ selectedChoices })}
          <div class="flex flex-wrap items-center gap-1">
            {#each selectedChoices.slice(0, maxShownSelection) as selectedChoice (selectedChoice.value)}
              <Badge variant="outline" rounded="full">
                {selectedChoice.label}
              </Badge>
            {/each}

            {#if selectedChoices.slice(maxShownSelection).length > 0}
              <Badge variant="outline" rounded="full">
                +{selectedChoices.slice(maxShownSelection).length} more
              </Badge>
            {/if}
          </div>
        {/snippet}
      </MultipleSelectDatasourceField>
    {/if}
  </div>

  {#snippet confirm()}
    <Button disabled={selectedDatasets.length === 0 && !selectAll} loading={submitting} onclick={submit}>Apply</Button>
  {/snippet}
</FormModal>

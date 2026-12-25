<script lang="ts">
  import FormModal from "@/components/app/overlays/modals/form-modal.svelte";
  import InputField from "@/components/app/forms/fields/input/input-field.svelte";

  import { labelConfigTemplateDataSource } from "@/data/model/dataset/label-config-template/record";
  import { showToast } from "@/components/ui/toast/index.svelte";
  import { showActionFailedToast } from "@/utils/error/error.toasts";

  import type { FormModalBaseProps } from "@/components/app/overlays/modals/form-modal.types";
  import type { LabelConfigTemplateRecord } from "@/data/model/dataset/label-config-template/record";
  import type { IConfig } from "@/plugin/v2/types";

  interface Props extends FormModalBaseProps {
    /** Create from a config (template screen). */
    config?: IConfig;
    modality?: string;
    organizationId?: number | string;
    /** Save as template: create from a dataset's current config (labels page). */
    sourceDatasetId?: string;
    baseVersionId?: string;
    onSaved?: (template: LabelConfigTemplateRecord) => void;
  }
  let {
    action,
    open = $bindable(),
    title,
    config,
    modality,
    organizationId,
    sourceDatasetId,
    baseVersionId,
    onSaved,
  }: Props = $props();

  let name = $state("");
  let submitting = $state(false);

  const disabledSaveButton = $derived(!name.trim());

  function resetForm() {
    name = "";
  }

  async function submit() {
    submitting = true;
    try {
      const attributes = sourceDatasetId
        ? { name, source_dataset_id: sourceDatasetId, base_version_id: baseVersionId }
        : { name, labeling_configuration: config, modality, organization_id: String(organizationId) };

      const res = await labelConfigTemplateDataSource.create({ attributes }, { showErrorToast: false });
      showToast.success({ title: "Template created", description: ` The template "${name}" has been created.` });
      onSaved?.(res.data);
      open = false;
      resetForm();
    } catch (error) {
      showActionFailedToast(error);
    } finally {
      submitting = false;
    }
  }
</script>

<FormModal
  {action}
  {title}
  loading={submitting}
  disabled={disabledSaveButton}
  onCancel={resetForm}
  onConfirm={submit}
  bind:open
>
  <section class="px-1 pb-1">
    <InputField
      name="label_config_template.name"
      label="Name"
      placeholder="Template name"
      required
      value={name}
      oninput={(e) => (name = e.currentTarget.value)}
    />
  </section>
</FormModal>

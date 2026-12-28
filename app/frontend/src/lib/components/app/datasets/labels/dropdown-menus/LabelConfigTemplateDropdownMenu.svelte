<script lang="ts">
  import { ArrowDownIcon, ChevronsUpDownIcon, FileIcon, LayersIcon } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LabelConfigTemplateManagementSheet from "@/components/app/datasets/labels/overlays/LabelConfigTemplateManagementSheet.svelte";
  import DropdownMenus from "@/components/app/dropdown-menus/dropdown-menus.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import Can from "@/security/can.svelte";

  import { showToast } from "@/components/ui/toast/index.svelte";
  import { showActionFailedToast } from "@/utils/error/error.toasts";
  import {
    LabelConfigTemplateRecord,
    labelConfigTemplateDataSource,
  } from "@/data/model/dataset/label-config-template/record";

  import type { IDropdownMenuItem, IDropdownMenus } from "@/components/app/dropdown-menus/types";

  interface Props {
    modality: string;
    organizationId: number | string;
    /** Apply a template's latest version to this dataset. */
    onApplyTemplate: (template: LabelConfigTemplateRecord) => Promise<void> | void;
    /** Called when the browse-templates sheet closes, so the host can refresh. */
    onSheetClosed?: () => void;
  }
  let { modality, organizationId, onApplyTemplate, onSheetClosed }: Props = $props();

  let labelConfigTemplateManagementDialogOpen = $state(false);
  let templates = $state<LabelConfigTemplateRecord[]>([]);

  async function loadTemplates() {
    try {
      const res = await labelConfigTemplateDataSource.list({
        fields: { [LabelConfigTemplateRecord.type]: ["name", "latest_version", "latest_version_id"] },
        filters: { modality, organization_id: organizationId, archived: false },
        noCache: true,
      });
      templates = res.data;
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  onMount(loadTemplates);

  /** Apply a template's latest version, refusing one without a latest version. */
  function applyTemplate(template: LabelConfigTemplateRecord): void {
    if (!template.latest_version_id) {
      showToast.error({
        title: "No version to apply",
        description: `"${template.name}" has no latest version to apply.`,
      });
      return;
    }
    void onApplyTemplate(template);
  }

  const applyItems = $derived<IDropdownMenuItem[]>(
    templates.length === 0
      ? [{ label: "No templates to apply", disabled: true }]
      : templates.map((template) => ({
          label: template.name,
          icon: FileIcon,
          action: () => applyTemplate(template),
        })),
  );

  const menus = $derived<IDropdownMenus>({
    actions: {
      items: [
        {
          label: "Browse templates",
          icon: ArrowDownIcon,
          action: () => {
            labelConfigTemplateManagementDialogOpen = true;
          },
        },
        {
          label: "Apply template",
          icon: LayersIcon,
          items: {
            apply: {
              items: applyItems,
            },
          },
        },
      ],
    },
  });
</script>

<Can action="update" resource="dataset:label_config_templates" scopes={["as_org_owner", "as_user"]}>
  <DropdownMenus {menus}>
    {#snippet trigger({ props })}
      <Button {...props} variant="outline" class="w-auto">
        <LayersIcon />
        Label Templates
        <ChevronsUpDownIcon />
      </Button>
    {/snippet}
  </DropdownMenus>
</Can>

<LabelConfigTemplateManagementSheet
  bind:open={labelConfigTemplateManagementDialogOpen}
  datasetModality={modality}
  {organizationId}
  onMutated={loadTemplates}
  onClosed={onSheetClosed}
/>

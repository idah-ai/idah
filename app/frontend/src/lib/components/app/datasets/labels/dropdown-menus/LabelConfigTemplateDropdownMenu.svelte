<script lang="ts">
  import { ArrowDownIcon, ChevronsUpDownIcon, FileIcon, LayersIcon } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LabelConfigTemplateManagementSheet from "@/components/app/datasets/labels/overlays/LabelConfigTemplateManagementSheet.svelte";
  import DropdownMenus from "@/components/app/dropdown-menus/dropdown-menus.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import Can from "@/security/can.svelte";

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
  }
  let { modality, organizationId, onApplyTemplate }: Props = $props();

  let labelConfigTemplateManagementDialogOpen = $state(false);
  let templates = $state<LabelConfigTemplateRecord[]>([]);

  async function loadTemplates() {
    try {
      const res = await labelConfigTemplateDataSource.list({
        fields: { [LabelConfigTemplateRecord.type]: ["name", "latest_version", "latest_version_id"] },
        filters: { modality },
      });
      templates = res.data;
    } catch (error) {
      showActionFailedToast(error);
    }
  }

  onMount(loadTemplates);

  function updateTemplates(fetchedTemplates: LabelConfigTemplateRecord[]) {
    templates = fetchedTemplates;
  }

  const applyItems = $derived<IDropdownMenuItem[]>(
    templates.length === 0
      ? [{ label: "No templates to apply", disabled: true }]
      : templates.map((template) => ({
          label: template.name,
          icon: FileIcon,
          action: () => onApplyTemplate(template),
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
  onMutated={updateTemplates}
/>

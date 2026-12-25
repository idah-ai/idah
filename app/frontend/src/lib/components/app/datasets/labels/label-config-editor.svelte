<script lang="ts">
  import { untrack } from "svelte";
  import {
    BoltIcon,
    CircleAlertIcon,
    CopyIcon,
    EllipsisVerticalIcon,
    GripVerticalIcon,
    PlusIcon,
    Trash2Icon,
    WorkflowIcon,
  } from "@lucide/svelte";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import PropertyCard from "@/components/app/datasets/labels/cards/property-card.svelte";
  import CategoryTree from "@/components/app/datasets/labels/categories/category-tree.svelte";
  import {
    setLabelConfigController,
    type LabelConfigController,
  } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import { groupConfigKeys } from "@/components/app/datasets/labels/label-config-groups";
  import ApplyToDatasetsModal from "@/components/app/datasets/labels/overlays/apply-to-datasets-modal.svelte";
  import DropdownMenus from "@/components/app/dropdown-menus/dropdown-menus.svelte";
  import Tooltips from "@/components/app/tooltips/tooltips.svelte";
  import { Button } from "@/components/ui/button";
  import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
  import Can from "@/security/can.svelte";

  import { cn } from "@/utils";
  import { humanize } from "@/utils/string";

  import type { IDropdownMenus } from "@/components/app/dropdown-menus/types";
  import type { ModalityShape, ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";
  import type { IConfigProperty, IConfigValue } from "@/plugin/v2/types";
  import type { Resource, Scope } from "@/security/types";

  // Props
  interface Props {
    modality: string;
    shapes: ModalityShapes;
    tagging: ModalityTagging;
    /** Human-readable modality label from the plugin manifest (e.g. "Video"). */
    modalityLabel: string;
    controller: LabelConfigController;
    permission: { resource: Resource; scopes?: Scope[]; projectId?: string; minRole?: string };
    /** Whether to show the "apply this version to other datasets" affordance
     *  (only meaningful when the dataset is on the latest version of a shared
     *  template, not on its own config). */
    applyToDatasetsVersionId?: string | null;
    /** The template this dataset is on, so the apply modal's "select all" can
     *  target the datasets already on that template. */
    applyToDatasetsTemplateId?: string | null;
    /** Current dataset id, used to exclude it from the apply-to-datasets target list. */
    datasetId?: string;
    /** Render the config without any editing affordances (e.g. viewing an old version). */
    readonly?: boolean;
  }
  let {
    modality,
    shapes,
    tagging,
    modalityLabel,
    controller,
    permission,
    applyToDatasetsVersionId = null,
    applyToDatasetsTemplateId = null,
    datasetId,
    readonly = false,
  }: Props = $props();

  // Share the controller instance with descendants (CategoryTree reads its orderMap).
  setLabelConfigController(untrack(() => controller));

  let labelConfig = $derived(controller.labelConfig);

  // Variables
  let openApplyToDatasetsModal = $state(false);
  // Selection lives in the controller so load()/apply() can point it at the
  // first shape (e.g. after applying a template).
  let selectedLabelConfig = $derived(labelConfig[controller.selectedConfigKey] ?? null);

  let orderedConfigKeys = $derived(controller.getOrderedConfigKeys(labelConfig));

  /** Config keys grouped by their section (one group per section, in the order
   *  the sections first appear). */
  let orderedConfigGroups = $derived(groupConfigKeys(orderedConfigKeys, shapes, tagging));

  /** Drag-and-drop reorder state for the shape (configuration) list. */
  let shapeDragState = $state<{
    draggedKey: string | null;
    dragOverKey: string | null;
    dropPosition: "before" | "after" | null;
  }>({ draggedKey: null, dragOverKey: null, dropPosition: null });

  const shapeDrag = {
    get draggedKey() {
      return shapeDragState.draggedKey;
    },
    get dragOverKey() {
      return shapeDragState.dragOverKey;
    },
    get dropPosition() {
      return shapeDragState.dropPosition;
    },
    start(key: string) {
      shapeDragState.draggedKey = key;
    },
    over(e: DragEvent, targetKey: string) {
      const dragged = shapeDragState.draggedKey;
      if (!dragged || dragged === targetKey) return;
      e.preventDefault();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      shapeDragState.dragOverKey = targetKey;
      shapeDragState.dropPosition = e.clientY > rect.top + rect.height / 2 ? "after" : "before";
    },
    leave() {
      shapeDragState.dragOverKey = null;
      shapeDragState.dropPosition = null;
    },
    end() {
      shapeDragState.draggedKey = null;
      shapeDragState.dragOverKey = null;
      shapeDragState.dropPosition = null;
    },
    drop(e: DragEvent, targetKey: string) {
      e.preventDefault();
      const dragged = shapeDragState.draggedKey;
      const pos = shapeDragState.dropPosition;
      if (dragged && pos && dragged !== targetKey) {
        controller.reorderShape(dragged, targetKey, pos);
      }
      shapeDrag.end();
    },
  };
  let hasAtLeastOneCategory: boolean = $derived(selectedLabelConfig ? selectedLabelConfig.values.length > 0 : false);
  let hasAtLeastOneProperty: boolean = $derived(
    selectedLabelConfig ? selectedLabelConfig.properties.length > 0 : false,
  );

  let labelConfigMenus: IDropdownMenus = $derived({
    shapes: {
      label: "Shapes",
      items: Object.entries(shapes).map(([shapeKey, shape]) => {
        return {
          label: shape.label,
          disabled: Object.keys(labelConfig).includes(`${modality}:${shapeKey}`),
          action: () => {
            controller.addLabelConfig(`${modality}:${shapeKey}`);
            controller.selectedConfigKey = `${modality}:${shapeKey}`;
          },
        };
      }),
    },
    tagging: {
      label: "Tagging",
      items: [
        ...Object.entries(tagging).map(([taggingKey, tag]) => {
          return {
            label: tag.label,
            disabled: Object.keys(labelConfig).includes(`${modality}:${taggingKey}`),
            action: () => {
              controller.addLabelConfig(`${modality}:${taggingKey}`);
              controller.selectedConfigKey = `${modality}:${taggingKey}`;
            },
          };
        }),
        {
          label: modalityLabel || "Root",
          disabled: Object.keys(labelConfig).includes("entry:root"),
          action: () => {
            controller.addLabelConfig("entry:root");
            controller.selectedConfigKey = "entry:root";
          },
        },
      ],
    },
  });

  function getLabelConfigActionMenus(labelConfigKey: string): IDropdownMenus {
    return {
      actions: {
        items: [
          {
            label: "Duplicate configuration to",
            icon: CopyIcon,
            items: {
              shapes: {
                label: "Shapes",
                items: Object.entries(shapes).map(([shapeKey, shape]) => {
                  return {
                    label: shape.label,
                    disabled: labelConfigKey === `${modality}:${shapeKey}`,
                    action: () => {
                      controller.duplicateConfig(labelConfigKey, `${modality}:${shapeKey}`);
                    },
                  };
                }),
              },
              tagging: {
                label: "Tagging",
                items: [
                  ...Object.entries(tagging).map(([taggingKey, tag]) => {
                    return {
                      label: tag.label,
                      disabled: labelConfigKey === `${modality}:${taggingKey}`,
                      action: () => {
                        controller.duplicateConfig(labelConfigKey, `${modality}:${taggingKey}`);
                      },
                    };
                  }),
                  {
                    label: modalityLabel || "Root",
                    disabled: labelConfigKey === "entry:root",
                    action: () => {
                      controller.duplicateConfig(labelConfigKey, "entry:root");
                    },
                  },
                ],
              },
            },
          },
          {
            label: "Remove configuration",
            icon: Trash2Icon,
            action: () => {
              removeLabelConfig(labelConfigKey);
            },
          },
        ],
      },
    };
  }

  // Functions
  function getSelectLabelConfigLabel(selectedLabelConfigKey: string): string {
    if (!selectedLabelConfigKey) return "";

    if (selectedLabelConfigKey === "entry:root") {
      return `"${modalityLabel || "Root"}"`;
    }

    const shapeKey = selectedLabelConfigKey.split(":").slice(1).join(":");
    const currentShape = shapes[shapeKey] as ModalityShape;
    const currentTagging = tagging[shapeKey] as ModalityShape | undefined;
    if (currentShape) return `"${currentShape.label}"`;
    if (currentTagging) return `"${currentTagging.label}"`;
    return `"${humanize(shapeKey.replace(":", " "))}"`;
  }

  function selectConfigKey(key: string) {
    controller.selectedConfigKey = key;
  }

  function removeLabelConfig(key: string) {
    if (controller.selectedConfigKey === key) {
      controller.selectedConfigKey = controller.getOrderedConfigKeys().find((k) => k !== key) || "";
    }

    controller.removeLabelConfig(key);
  }

  function addCategory(nodeId?: string) {
    controller.addCategory(nodeId);
  }

  function editCategoryId(oldId: string, newId: string) {
    controller.editCategoryId(oldId, newId);
  }

  function editCategory(editedCategory: IConfigValue) {
    controller.editCategory(editedCategory);
  }

  function removeCategory(categoryId: string) {
    controller.removeCategory(categoryId);
  }

  function reorderCategory(draggedId: string, targetId: string, position: "before" | "after") {
    controller.reorderCategory(draggedId, targetId, position);
  }

  function addNewProperty() {
    controller.addProperty({
      id: `property-${new Date().getTime()}`,
      label: "New Property",
      type: "text",
      description: "",
      required: false,
      format: {},
      visibility: true,
    });
  }

  function setProperty(property: IConfigProperty): boolean {
    return controller.setProperty(property);
  }

  function changeSelectableCategory(editedCategory: IConfigValue, selectable: boolean) {
    controller.changeSelectableCategory(editedCategory, selectable);
  }

  function removeProperty(propertyId: string) {
    controller.removeProperty(propertyId);
  }
</script>

<section class="flex h-full w-full flex-col gap-2 lg:flex-row">
  <!-- LABEL CONFIG::NAVIGATION -->
  <div class="flex w-full lg:max-w-80 lg:min-w-72">
    <Card class="h-full w-full gap-2">
      <CardHeader>
        <CardTitle>Configurations</CardTitle>
        <CardDescription class="text-xs">Select a label configuration to manage</CardDescription>

        {#if !readonly}
          <Can
            action="update"
            resource={permission.resource}
            scopes={permission.scopes}
            projectId={permission.projectId}
            minRole={permission.minRole}
          >
            <CardAction>
              {#if applyToDatasetsVersionId}
                <Tooltips align="center">
                  {#snippet trigger()}
                    <Button variant="secondary" size="icon-sm" onclick={() => (openApplyToDatasetsModal = true)}>
                      <CopyIcon />
                    </Button>
                  {/snippet}

                  {#snippet content()}
                    Apply this version to other datasets
                  {/snippet}
                </Tooltips>
              {/if}

              <DropdownMenus menus={labelConfigMenus} align="end">
                {#snippet trigger({ props })}
                  <Button {...props} variant="secondary" size="icon-sm">
                    <PlusIcon />
                  </Button>
                {/snippet}
              </DropdownMenus>
            </CardAction>
          </Can>
        {/if}
      </CardHeader>

      <CardContent class="flex flex-col gap-2">
        {#each orderedConfigGroups as { group, keys } (group)}
          {#if group}
            <div class="text-muted-foreground mt-1 text-xs font-semibold tracking-wide uppercase first:mt-0">
              {group}
            </div>
          {/if}

          {#each keys as labelConfigKey (labelConfigKey)}
            {@const isSelect = controller.selectedConfigKey === labelConfigKey}
            {@const shapeKey = labelConfigKey.split(":").slice(1).join(":")}
            {@const currentShape = shapes[shapeKey] as ModalityShape}
            {@const currentTagging = tagging[shapeKey] as ModalityShape | undefined}
            {@const labelConfigKeyDisplay = labelConfigKey.split(":").slice(1).join(":").replace(":", " ")}
            <div
              role="listitem"
              class={cn("group/shape relative flex w-full items-center gap-1 rounded-md pr-5", {
                "before:bg-primary before:absolute before:inset-x-0 before:-top-px before:z-10 before:h-0.5":
                  shapeDrag.dragOverKey === labelConfigKey && shapeDrag.dropPosition === "before",
                "after:bg-primary after:absolute after:inset-x-0 after:-bottom-px after:z-10 after:h-0.5":
                  shapeDrag.dragOverKey === labelConfigKey && shapeDrag.dropPosition === "after",
                "opacity-50": shapeDrag.draggedKey === labelConfigKey,
              })}
              ondragover={(e) => shapeDrag.over(e, labelConfigKey)}
              ondragleave={shapeDrag.leave}
              ondrop={(e) => shapeDrag.drop(e, labelConfigKey)}
            >
              {#if !readonly}
                <Can
                  action="update"
                  resource={permission.resource}
                  scopes={permission.scopes}
                  projectId={permission.projectId}
                  minRole={permission.minRole}
                >
                  <span
                    role="button"
                    tabindex="-1"
                    aria-label="Drag to reorder configuration"
                    draggable="true"
                    class="shrink-0 cursor-grab opacity-0 transition-opacity duration-200 group-hover/shape:opacity-100 active:cursor-grabbing"
                    ondragstart={(e) => {
                      e.dataTransfer?.setData("text/plain", labelConfigKey);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      shapeDrag.start(labelConfigKey);
                    }}
                    ondragend={shapeDrag.end}
                  >
                    <GripVerticalIcon class="text-muted-foreground size-4" />
                  </span>
                </Can>
              {/if}

              <Button
                variant={isSelect ? "default" : "secondary"}
                class={cn(
                  "group w-full justify-start pr-1",
                  controller.hasConfigVisibilityErrors(labelConfigKey) &&
                    "bg-destructive/5 border-destructive/50 text-destructive hover:bg-destructive/10 hover:border-destructive",
                )}
                onclick={() => selectConfigKey(labelConfigKey)}
              >
                {currentShape
                  ? currentShape.label
                  : currentTagging
                    ? currentTagging.label
                    : labelConfigKey === "entry:root" && modalityLabel
                      ? modalityLabel
                      : humanize(labelConfigKeyDisplay)}

                {#if controller.hasConfigVisibilityErrors(labelConfigKey)}
                  <Tooltips align="center">
                    {#snippet trigger()}
                      <CircleAlertIcon
                        class="fill-destructive text-primary-foreground size-4 shrink-0"
                        aria-label="Visibility error"
                      />
                    {/snippet}

                    {#snippet content()}
                      Visibility conditions in this configuration reference a category or property that no longer
                      exists.
                    {/snippet}
                  </Tooltips>
                {/if}

                {#if !readonly}
                  <DropdownMenus menus={getLabelConfigActionMenus(labelConfigKey)} align="end">
                    {#snippet trigger({ props })}
                      <Button
                        {...props}
                        variant="ghost"
                        size="icon-sm"
                        class={cn("ml-auto opacity-0 transition-opacity duration-200 group-hover:opacity-100 ", {
                          "opacity-100": props["data-state"] === "open",
                        })}
                      >
                        <EllipsisVerticalIcon />
                      </Button>
                    {/snippet}
                  </DropdownMenus>
                {/if}
              </Button>
            </div>
          {/each}
        {:else}
          <ResponseBlock
            title="No label configurations Yet"
            description="Add a label configuration to get started"
            icon={BoltIcon}
            size="sm"
          ></ResponseBlock>
        {/each}
      </CardContent>
    </Card>
  </div>

  <!-- LABEL CONFIG::CATEGORIES & PROPERTIES -->
  <div class="grid min-w-0 flex-1 grid-cols-1 gap-2 lg:grid-cols-2">
    <!-- CATEGORIES -->
    <Card class="h-full min-w-0 gap-2">
      <CardHeader>
        <CardTitle>Categories</CardTitle>
        <CardDescription class="text-xs">
          Manage the categories for the {getSelectLabelConfigLabel(controller.selectedConfigKey)} label configuration
        </CardDescription>

        <CardAction>
          {#if !readonly && hasAtLeastOneCategory}
            <Button size="sm" onclick={() => addCategory()}>
              <PlusIcon />
              New Category
            </Button>
          {/if}
        </CardAction>
      </CardHeader>

      <CardContent>
        {#if selectedLabelConfig}
          <CategoryTree
            values={selectedLabelConfig.values}
            onAddCategory={addCategory}
            onEditCategoryId={editCategoryId}
            onEditCategory={editCategory}
            onChangeSelectableCategory={changeSelectableCategory}
            onRemoveCategory={removeCategory}
            onReorderCategory={reorderCategory}
            {readonly}
          />
        {:else}
          <ResponseBlock
            title="No categories yet"
            description="Add a label configuration to get started"
            icon={WorkflowIcon}
            size="sm"
          ></ResponseBlock>
        {/if}
      </CardContent>
    </Card>

    <!-- PROPERTIES -->
    <Card class="h-full min-w-0 gap-2">
      <CardHeader>
        <CardTitle>Properties</CardTitle>
        <CardDescription class="text-xs">
          Manage the properties for the {getSelectLabelConfigLabel(controller.selectedConfigKey)} label configuration
        </CardDescription>

        <CardAction>
          {#if !readonly && hasAtLeastOneProperty}
            {@render AddNewPropertyButton()}
          {/if}
        </CardAction>
      </CardHeader>

      <CardContent class="flex flex-col gap-2">
        {#if selectedLabelConfig}
          {#each Object.values(selectedLabelConfig.properties) as property (property.id)}
            <PropertyCard
              {property}
              categories={selectedLabelConfig.values}
              properties={selectedLabelConfig.properties}
              visibilityErrors={controller.getPropertyVisibilityErrors(controller.selectedConfigKey, property.id)}
              onSetProperty={setProperty}
              onRemoveProperty={removeProperty}
              {readonly}
            />
          {:else}
            <ResponseBlock
              icon={BoltIcon}
              title="No properties yet"
              description="Create properties to get started"
              size="sm"
            >
              {#snippet actions()}
                {#if !readonly}
                  {@render AddNewPropertyButton()}
                {/if}
              {/snippet}
            </ResponseBlock>
          {/each}
        {:else}
          <ResponseBlock
            title="No properties yet"
            description="Add a label configuration to get started"
            icon={BoltIcon}
            size="sm"
          ></ResponseBlock>
        {/if}
      </CardContent>
    </Card>
  </div>
</section>

{#snippet AddNewPropertyButton()}
  <Button size="sm" onclick={addNewProperty}>
    <PlusIcon />
    New Property
  </Button>
{/snippet}

{#if applyToDatasetsVersionId}
  <ApplyToDatasetsModal
    action="create"
    versionId={applyToDatasetsVersionId}
    {modality}
    {datasetId}
    templateId={applyToDatasetsTemplateId ?? undefined}
    bind:open={openApplyToDatasetsModal}
  />
{/if}

<script lang="ts">
  import { Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent } from "$lib/components/ui/Sidebar";
  import { Tabs, TabsContent, TabsList, TabsTrigger } from "$lib/components/ui/Tabs";
  import Tooltips from "$lib/components/ui/Tooltips/Tooltips.svelte";
  import Kbd from "$lib/components/ui/Kbd/Kbd.svelte";
  import KbdGroup from "$lib/components/ui/Kbd/KbdGroup.svelte";
  import { getShortcutLabel } from "$lib/components/ui/Kbd/utils";

  import SelectionPanel from "$lib/components/App/SelectionPanel/SelectionPanel.svelte";
  import TaggingPanel from "$lib/components/App/SelectionPanel/_TaggingPanel.svelte";
  import RemovedToolNotice from "$lib/components/App/RemovedTool/RemovedToolNotice.svelte";

  import { annotation } from "$lib/state/annotation.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { sidebarTabs } from "$lib/state/sidebar-tabs.svelte";
  import { viewport } from "$lib/state/viewport.svelte";

  import { ENTRY_ROOT, type IImageAnnotationRecord, type IImageAnnotationValue } from "$lib/types";

  // Props
  let {
    sidebarWidthRem = 20,
    annotationId,
    annotationValue,
    onEditValue,
    onReSelectCategory,
    entryRootAnnotation,
    onEntryRootChange,
    onDeleteEntryRoot,
  }: {
    sidebarWidthRem?: number;
    annotationId?: string;
    annotationValue: IImageAnnotationValue;
    onEditValue: (
      category: string | undefined,
      mode: string,
      properties?: Record<string, unknown>,
      propertyId?: string,
    ) => void;
    onReSelectCategory?: (reselectedCategoryId: string) => void;
    entryRootAnnotation?: IImageAnnotationRecord;
    onEntryRootChange?: (value: IImageAnnotationValue) => boolean;
    onDeleteEntryRoot?: () => void;
  } = $props();

  // Variables
  let mode = $derived(viewport.mode);
  let selAnnotation = $derived(selection.value);

  // The active shape type the Annotations tab should configure/validate against:
  // the selected annotation's real shape type when editing, otherwise the active
  // tool (viewport.mode). entry:root is edited only through the Tagging tab now,
  // so it is never a target here.
  let selectedShapeType = $derived.by<string | undefined>(() => {
    if (selAnnotation) return (selAnnotation as any)?.shape_type;
    return mode;
  });

  // Derived disabled state using the annotation lock. entry:root is never shown
  // on the Annotations tab, so its lock no longer affects this tab's editability.
  let disabled = $derived(
    (selAnnotation && annotation.isLocked(selAnnotation)) ||
      !["annotate", "review"].includes(getDriver().workflowStep),
  );

  // Tagging tab disabled state: follows the same editability rules as the
  // Annotations tab (workflow step + lock state of the existing entry:root record).
  let taggingDisabled = $derived(
    (entryRootAnnotation && annotation.isLocked(entryRootAnnotation)) ||
      !["annotate", "review"].includes(getDriver().workflowStep),
  );

  let activeRightTab = $derived(sidebarTabs.rightTab);

  // Hide the whole tab bar when no tag config exists (image only has entry:root).
  let showTabs = $derived(Boolean(getDriver().config[ENTRY_ROOT]));

  // ── Selection-driven tab switching ─────────────────────────────────────
  // Selecting an annotation routes to the appropriate tab:
  //   - entry:root → tagging
  //   - any shaped (drawable) annotation → annotations
  $effect(() => {
    const sel = selection.value;
    if (!sel) return;
    if (sel.type === "annotation") {
      const shapeType = (sel as any)?.shape_type;
      if (shapeType === ENTRY_ROOT) {
        sidebarTabs.rightTab = "tagging";
      } else {
        sidebarTabs.rightTab = "annotations";
      }
    }
  });

  // Selecting a drawable tool (bounding-box / polygon / etc.) switches to the
  // Annotations tab so the create form is visible, as it was before the tabs.
  $effect(() => {
    if (viewport.isCreationMode) sidebarTabs.rightTab = "annotations";
  });

  // ── Entry-root tab: keep the entry:root annotation as the active selection ──
  // When the user is on the Tagging tab and an entry:root record exists, it must
  // be the active global selection so the generic per-selection commands (delete,
  // hide, lock, …) work on it. Guard against re-triggering the inverse effect
  // above (which switches to this tab when entry:root is selected).
  $effect(() => {
    if (sidebarTabs.rightTab !== "tagging") return;
    if (!entryRootAnnotation) return;
    if (selection.isAnnotationSelected(entryRootAnnotation.id)) return;
    selection.selectAnnotation(entryRootAnnotation as any);
  });

  // When the entry:root annotation is deselected while still on the Tagging tab,
  // switch back to the Annotations tab so the Tagging tab never shows an
  // empty/awkward state. This only fires on the transition from "entry:root was
  // selected" to "nothing is selected" — if no entry:root exists yet, the user is
  // legitimately on a create form and must not be bounced back.
  $effect(() => {
    if (sidebarTabs.rightTab !== "tagging") return;
    if (!entryRootAnnotation) return;
    if (selection.isAnnotationSelected(entryRootAnnotation.id)) return;
    sidebarTabs.rightTab = "annotations";
  });

  // Functions
  function categorySelection(shape_type: string, categoryId?: string) {
    if (categoryId) onEditValue(categoryId, shape_type);
  }

  /** Clicking a tab deselects synchronously and switches the tab directly, so
   *  the target tab never renders with a stale selection. (The shortcut commands
   *  do the same inside their do(), which runs synchronously for these no-undo
   *  navigation commands.) */
  function handleOuterTabClick(tab: "annotations" | "tagging") {
    selection.deselect();
    sidebarTabs.rightTab = tab;
  }

  function shortcutLabel(commandName: string): string | undefined {
    const raw = getDriver().command.getShortcut(commandName);
    return raw ? getShortcutLabel(raw) : undefined;
  }

  // bits-ui's Tabs uses roving-tabindex arrow-key navigation on the TabsList,
  // which would steal the arrow keys from the image workspace's key handling.
  // Stop arrow/Home/End keys from being consumed here so they reach the
  // workspace's window-level keydown handler instead.
  function handleTabsListKeydown(e: KeyboardEvent) {
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.stopPropagation();
    }
  }
</script>

<Sidebar variant="inset" collapsible="none" style="width: {sidebarWidthRem}rem;" side="right">
  <SidebarContent>
    <SidebarGroup class="p-3">
      <SidebarGroupContent>
        <RemovedToolNotice />
        {#if showTabs}
          <Tabs bind:value={activeRightTab}>
            <TabsList class="w-full" onkeydown={handleTabsListKeydown}>
              <Tooltips class="flex-1 flex">
                {#snippet trigger()}
                  <TabsTrigger value="annotations" class="w-full text-xs" onclick={() => handleOuterTabClick("annotations")}>
                    Annotations
                  </TabsTrigger>
                {/snippet}
                {#snippet content()}
                  <div class="flex items-center gap-4">
                    <span>Annotations</span>
                    {#if shortcutLabel("idah-image:sidebar-tab.selection")}
                      <KbdGroup>
                        <Kbd class="border">{shortcutLabel("idah-image:sidebar-tab.selection")}</Kbd>
                      </KbdGroup>
                    {/if}
                  </div>
                {/snippet}
              </Tooltips>
              <Tooltips class="flex-1 flex">
                {#snippet trigger()}
                  <TabsTrigger value="tagging" class="w-full text-xs" onclick={() => handleOuterTabClick("tagging")}>
                    Tagging
                  </TabsTrigger>
                {/snippet}
                {#snippet content()}
                  <div class="flex items-center gap-4">
                    <span>Tagging</span>
                    {#if shortcutLabel("idah-image:sidebar-tab.tagging")}
                      <KbdGroup>
                        <Kbd class="border">{shortcutLabel("idah-image:sidebar-tab.tagging")}</Kbd>
                      </KbdGroup>
                    {/if}
                  </div>
                {/snippet}
              </Tooltips>
            </TabsList>

            <TabsContent value="annotations">
              {#key [annotationValue, mode, selectedShapeType]}
                <SelectionPanel
                  selectedCategory={annotationValue.category || ""}
                  {annotationId}
                  annotationValue={annotationValue || {}}
                  onSelectCategory={(selectedCategoryId) =>
                    categorySelection(selectedShapeType ?? "", selectedCategoryId)}
                  onReSelectCategory={(reselectedCategoryId) => onReSelectCategory?.(reselectedCategoryId)}
                  onEditValue={(value, propertyId) =>
                    value &&
                    onEditValue(
                      value.category as string | undefined,
                      selectedShapeType ?? "",
                      value.properties,
                      propertyId,
                    )}
                  {disabled}
                />
              {/key}
            </TabsContent>

            <TabsContent value="tagging">
              <TaggingPanel
                entryRootAnnotation={entryRootAnnotation}
                onCreateOrUpdate={onEntryRootChange}
                onDelete={onDeleteEntryRoot ?? (() => {})}
                disabled={taggingDisabled}
              />
            </TabsContent>
          </Tabs>
        {:else}
          {#key [annotationValue, mode, selectedShapeType]}
            <SelectionPanel
              selectedCategory={annotationValue.category || ""}
              {annotationId}
              annotationValue={annotationValue || {}}
              onSelectCategory={(selectedCategoryId) =>
                categorySelection(selectedShapeType ?? "", selectedCategoryId)}
              onReSelectCategory={(reselectedCategoryId) => onReSelectCategory?.(reselectedCategoryId)}
              onEditValue={(value, propertyId) =>
                value &&
                onEditValue(
                  value.category as string | undefined,
                  selectedShapeType ?? "",
                  value.properties,
                  propertyId,
                )}
              {disabled}
            />
          {/key}
        {/if}
      </SidebarGroupContent>
    </SidebarGroup>
  </SidebarContent>
</Sidebar>

<script lang="ts">
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";

  import { Button } from "$lib/components/ui/Button";
  import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/Popover";
  import { ResizablePane, ResizablePaneGroup } from "$lib/components/ui/Resizable";

  import { createPropertyDraft, updatePropertyDraft } from "$lib/utils/property-defaults";
  import { resolveEntryRoot } from "$lib/utils/tagging-annotations";
  import { annotation } from "$lib/state/annotation.svelte";
  import { categoryPicker } from "$lib/state/category-picker";
  import { data } from "$lib/state/data.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { entryRoot } from "$lib/state/entry-root.svelte";
  import { media } from "$lib/state/media.svelte";
  import {
    IMAGE_BOUNDING_BOX,
    IMAGE_CIRCLE,
    IMAGE_ELLIPSE,
    IMAGE_LINE,
    IMAGE_POLYGON,
    IMAGE_MASK,
    NOTE_MODE,
    ENTRY_ROOT,
    NON_DRAWABLE_SHAPE_TYPES,
  } from "$lib/types";

  import AnnotationSidebar from "$lib/components/App/CategorySelector/AnnotationCategorySelector.svelte";
  import PropertiesSidebar from "$lib/components/App/CategorySelector/PropertiesCategorySelector.svelte";
  import ConfirmDialog from "$lib/components/App/ConfirmDialog/ConfirmDialog.svelte";
  import { showConfirmDeleteAnnotationsDialog } from "$lib/components/App/ConfirmDialog/confirm-delete";
  import ContextMenu from "$lib/components/App/ContextMenu/ContextMenu.svelte";
  import DebugConsole from "$lib/components/App/DebugConsole.svelte";
  import SelectionPanel from "$lib/components/App/SelectionPanel/SelectionPanel.svelte";
  import { requiredFullfilled } from "$lib/components/App/SelectionPanel";
  import { cleanProperties, cleanNoticeText } from "$lib/utils/clean-properties";
  import { showToast } from "$lib/components/ui/Toast/index.svelte";
  import Image from "$lib/components/App/Viewport/Image.svelte";
  import ShapesContainer, { type OnAddNewNoteParams } from "$lib/components/App/Viewport/Shapes/ShapesContainer.svelte";

  import type { IImageAnnotationRecord, IImageAnnotationShape, IImageAnnotationValue } from "$lib/types";
  import type { Point } from "$lib/utils/math/point";
  import { viewport } from "$lib/state/viewport.svelte";
  import { syncStatus } from "$lib/state/driver.svelte";
  import { maskTool } from "$lib/state/mask-tool.svelte";
  import { maskSession } from "$lib/state/mask-session.svelte";
  import { toolPanel } from "$lib/state/tool-panel.svelte";
  import FloatingToolPanel from "$lib/components/App/FloatingToolPanel/FloatingToolPanel.svelte";
  import MaskToolConfigurations from "$lib/components/App/MaskToolPanel/MaskToolConfigurations.svelte";
  import { handlePopoverCancel } from "./popover-cancel";

  // Local type aliases for V1-compatible annotation values
  type AnnotationAttributes = Record<string, unknown>;

  // Local derived aliases for V2 state
  let mode = $derived(viewport.mode);
  let selAnnotation = $derived(selection.value);

  // Positioned ancestor the floating tool panel is placed within and clamped to.
  let workspaceEl = $state<HTMLElement | null>(null);

  // Single deselect guard for the floating tool panel: leaving mask mode by any path —
  // Escape, picking another tool, entering review, a workflow-step change — dismisses it.
  // Tools opt the panel in by calling toolPanel.show() when they become active.
  onMount(() =>
    getDriver().onModeChange((e) => {
      if (e.newValue !== IMAGE_MASK) toolPanel.hide();
    }),
  );

  // Variables
  const editableWorkflowSteps = ["annotate", "review"];

  let mediaUrl = $derived(media.url);
  let workflowStep = $derived(getDriver().workflowStep);
  let mediaInfo: { meta: Record<string, unknown> } | undefined = $state(undefined);
  let editable = $derived<boolean>(editableWorkflowSteps.includes(workflowStep));
  let isNoteMode = $derived(mode === NOTE_MODE);

  // let image: Image | undefined = $state();
  // let image_container: HTMLDivElement | undefined = $state();
  let image_container: HTMLImageElement | undefined = $state();

  let annotationSidebarResizablePercentage = $state<number>(16);

  let annotationId = $derived<string | undefined>(selAnnotation?.id);

  /** Mutable category used during annotation creation/edit (popover category selection). */
  let pendingCategory: string | undefined = $state(undefined);
  /** Mutable open-ended properties used during annotation creation/edit. */
  let pendingValue: AnnotationAttributes = $state({});
  let pendingInput: AnnotationAttributes = {};

  let annotationValue = $derived.by(() => ({
    category: selAnnotation?.category ?? pendingCategory,
    properties: selAnnotation?.properties ?? pendingValue ?? {},
  }));

  function resetPending() {
    const draft = createPropertyDraft();
    pendingCategory = undefined;
    pendingValue = draft.properties;
    pendingInput = draft.input;
  }

  /** Whether the user can confirm the current annotation creation (has category + all required properties filled). */
  let canConfirm = $derived.by(() => {
    if (!editable || isNoteMode) return false;

    if (!shapeSelectionArgs) return false;
    if (!pendingCategory || pendingCategory === "") return false;
    const properties =
      getDriver().getFilteredConfig(shapeSelectionArgs[0], { category: pendingCategory, properties: pendingValue })
        ?.properties ?? [];

    return requiredFullfilled(pendingValue, properties);
  });

  let overlay: ShapesContainer | undefined = $state();
  let showPopOver = $state(false);

  /** Pending annotation (shape + value) waiting for category confirmation. */
  let pendingAnnotation = $derived.by<IImageAnnotationRecord | undefined>(() => {
    if (!shapeSelectionArgs) return undefined;
    const [type, points, extraProps] = shapeSelectionArgs;
    return {
      id: "pending",
      shape_type: type,
      shape_args: { points, ...extraProps } as IImageAnnotationShape,
      category: pendingCategory,
      properties: { ...pendingValue },
      metadata: {},
      synced: true,
    } as IImageAnnotationRecord;
  });

  /** Category color for the create-shape previews — uses the selected category from the toolbar or popover. */
  let categoryColor = $derived.by<string | undefined>(() => {
    if (!pendingCategory) return undefined;
    // Determine the active shape type — during drawing it's viewport.mode, during popover it's from shapeSelectionArgs
    const shapeType = shapeSelectionArgs?.[0] ?? viewport.mode;
    const config = getDriver().config[shapeType];
    const cat = config?.values?.find((v) => v.id === pendingCategory);
    return cat?.color ?? undefined;
  });
  $effect(() => {
    if (typeof window === "undefined") return;

    const handleKeydown = (e: KeyboardEvent) => {
      // Block all keyboard shortcuts while sync error is active.
      if (syncStatus.error !== null) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      const activeElement = document.activeElement as HTMLElement | null;
      const isTyping =
        activeElement?.tagName === "INPUT" || activeElement?.tagName === "TEXTAREA" || activeElement?.isContentEditable;

      if (isTyping) return;

      // Delegate to the V2 driver's keyboard resolution
      const consumed = getDriver().handleKeydown(e);
      if (consumed) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    window.addEventListener("keydown", handleKeydown);

    return () => {
      window.removeEventListener("keydown", handleKeydown);
    };
  });

  $effect(() => {
    const viewportMode = viewport.mode;

    // Reset pendingValue when getting out of drawing modes,
    // to avoid stale pendingValue when user switches back to drawing mode later
    if (
      viewportMode !== IMAGE_BOUNDING_BOX &&
      viewportMode !== IMAGE_CIRCLE &&
      viewportMode !== IMAGE_ELLIPSE &&
      viewportMode !== IMAGE_LINE &&
      viewportMode !== IMAGE_POLYGON &&
      viewportMode !== IMAGE_MASK
    ) {
      resetPending();
    }

    // When leaving mask mode (e.g. returning to DEFAULT_MODE), clear the
    // session buffer so any in-progress stroke doesn't remain visible.
    if (viewportMode !== IMAGE_MASK) {
      maskSession.reset();
    }

    // Deselect group or annotation when switching to drawing modes,
    // but keep the selection if it's a mask annotation (so we can edit it).
    if (viewport.isCreationMode) {
      const sel = selection.value;
      if (!sel || sel.shape_type !== IMAGE_MASK) {
        selection.deselect();
      }
    }
  });

  onMount(async () => {
    const driver = getDriver();
    const meta = driver.media.meta;
    mediaInfo = { meta };

    viewport.image.currentFrame.value = 0;

    // annotations are now derived from the global data store
    // The store is already preloaded in initDataStores()

    // Find entry-root annotation from the global store
    const entryRootAnnotation = (data.annotations?.items ?? []).find((ann) => ann.shape_type === "entry:root");
    if (entryRootAnnotation) entryRoot.value = entryRootAnnotation;
  });

  async function addAnnotation(
    shape: IImageAnnotationShape,
    shapeType: string,
    category?: string,
    properties: AnnotationAttributes = {},
  ) {
    if (!editable) return;

    getDriver().command.call("idah-image:annotation.add", { shape, shape_type: shapeType, category, properties });

    const timelineScrollAreaEl = document.getElementById("timeline-scroll-area");

    if (timelineScrollAreaEl) {
      const scrollContainer = timelineScrollAreaEl.querySelector(`[data-slot="scroll-area-viewport"]`) as HTMLElement;

      setTimeout(() => {
        // scroll to bottom most
        scrollContainer.scrollTo({
          top: scrollContainer.scrollHeight,
          behavior: "instant",
        });
      }, 100);
    }
  }

  async function removeAnnotation(annotationId: string) {
    if (!editable) return;
    getDriver().command.call("idah-image:annotation.delete", { annotationId });
  }

  function deleteAnnotation(annotation: IImageAnnotationRecord) {
    if (!editable) return;
    removeAnnotation(annotation.metadata!.id as string);
  }

  let shapeSelectionArgs:
    | [type: string, _points: Point[], extraProps: Record<string, unknown> | undefined]
    | undefined = $state();

  /** Clean the properties for a write, and warn when values were dropped. */
  function cleanForWrite(
    shapeType: string,
    category: string,
    properties: Record<string, unknown>,
  ): Record<string, unknown> {
    const { properties: cleaned, removed } = cleanProperties(getDriver(), shapeType, category, properties);
    const notice = cleanNoticeText(removed, getDriver().config[shapeType]?.properties ?? []);
    if (notice) showToast.warning({ title: notice });
    return cleaned;
  }

  function onEditValue(
    category: string | undefined,
    valueMode: string,
    properties?: AnnotationAttributes,
    propertyId?: string,
  ) {
    if (!editable) return;

    if (valueMode === ENTRY_ROOT && !selAnnotation && entryRoot.value?.metadata?.id)
      selection.selectAnnotation(entryRoot.value as any);

    const isDraft = !selAnnotation;
    const draft = isDraft ? updatePropertyDraft(getDriver(), valueMode, category, pendingInput, properties, propertyId) : undefined;
    if (draft) pendingInput = draft.input;

    // Drop the values the configuration no longer has before validating, so a
    // stale value can't block the save. A draft is cleaned silently — nothing of
    // it is stored yet, and pendingInput keeps what the annotator typed, so
    // switching back to the earlier category restores it. A real write warns.
    const baseProperties = (draft?.properties ?? properties ?? annotationValue.properties ?? {}) as Record<string, unknown>;
    const effectiveProperties = isDraft
      ? cleanProperties(getDriver(), valueMode, category ?? "", baseProperties).properties
      : cleanForWrite(valueMode, category ?? "", baseProperties);
    const requirementFullfilled = requiredFullfilled(
      effectiveProperties,
      getDriver().getFilteredConfig(valueMode, { category, properties: effectiveProperties })?.properties,
    );

    // wait for confirmation
    if (showPopOver) {
      // During creation (no selected annotation), store the value in pendingValue so
      // the SelectionPanel can display it and the Confirm button can read it.
      if (!selAnnotation) {
        pendingCategory = category;
        pendingValue = effectiveProperties;
      } else {
        selection.selectAnnotation({ ...selAnnotation, category, properties: effectiveProperties } as any);
      }
      return;
    }

    if (valueMode == "entry:root" && !selAnnotation) {
      if (category && category != "" && requirementFullfilled)
        addAnnotation({} as IImageAnnotationShape, valueMode, category, $state.snapshot(effectiveProperties));
    } else if (selAnnotation) {
      selection.selectAnnotation({ ...selAnnotation, category, properties: effectiveProperties } as any);
      if (requirementFullfilled)
        updateAnnotationValue(
          $state.snapshot(selAnnotation) as unknown as IImageAnnotationRecord,
          category,
          $state.snapshot(effectiveProperties),
        );
    } else if (valueMode !== ENTRY_ROOT) {
      // ── Mask category: prevent duplicates ───────────────────────────
      // If a mask annotation with this category already exists, select it
      // instead of entering drawing mode, and enter mask mode with brush
      // so the user can continue editing. Only one mask per category.
      // valueMode is always the shape type the category was picked under;
      // category IDs may be shared across shape types, so never infer mask
      // from the category ID alone.
      if (valueMode === IMAGE_MASK && category) {
        const existingMask = data.annotations?.items.find(
          (a) => a.shape_type === IMAGE_MASK && a.category === category,
        );
        if (existingMask) {
          selection.selectAnnotation(existingMask as any);
          // Enter mask mode, preserving the current sub-tool (brush or polygon)
          // if it's already a valid mask sub-tool. Only default to brush if
          // the current active tool isn't a mask sub-tool.
          viewport.mode = IMAGE_MASK;
          if (maskTool.active !== "brush" && maskTool.active !== "polygon") {
            maskTool.active = "brush";
          }
          toolPanel.show(MaskToolConfigurations);
          getDriver().toolbar.invalidate();
          return;
        }
      }

      // Sidebar category click: store category and enter drawing mode
      // When switching to a mask category from the sidebar, discard any
      // in-progress paint session that targets a different category than the
      // one being selected now.  This prevents pixels from an abandoned
      // new-mask attempt bleeding into the new one (Trigger 2).
      if (valueMode === IMAGE_MASK && maskSession.dirty.size > 0 && category !== pendingCategory) {
        maskSession.reset();
      }
      pendingCategory = category;
      pendingValue = effectiveProperties;
      viewport.mode = valueMode;
      // When entering mask mode from sidebar, preserve the current sub-tool
      // (brush or polygon) if already valid. Only default to brush if the
      // current active tool isn't a mask sub-tool.
      if (valueMode === IMAGE_MASK) {
        if (maskTool.active !== "brush" && maskTool.active !== "polygon") {
          maskTool.active = "brush";
        }
        toolPanel.show(MaskToolConfigurations);
        getDriver().toolbar.invalidate();
      }
    } else if (shapeSelectionArgs && requirementFullfilled) {
      showPopOver = false;
      onShapeSelection(...shapeSelectionArgs);
    }
  }

  /** Pick a category for the next annotation from a command (category.reuse-last), the same way a
   *  sidebar click does. The command clears the selection first. Returns false when the category
   *  is no longer in the label config. */
  function applyCategory(category: string, shapeType: string): boolean {
    if (!editable) return false;
    if (!getDriver().config[shapeType]?.values.some((v) => v.id === category)) return false;
    onEditValue(category, shapeType);
    return true;
  }

  $effect(() => categoryPicker.attach(applyCategory));

  /** Called by the Confirm button / Enter key in the popover.
   *  Creates the annotation with the value the user picked (category + any properties). */
  function confirmCreateAnnotation(type: string, _points: Point[] = [], _extraProps: Record<string, unknown> = {}) {
    if (!editable || isNoteMode) return;

    let points = $state.snapshot(_points) as Point[];
    const category = pendingCategory;
    const properties = cleanForWrite(
      type,
      category ?? "",
      ($state.snapshot(pendingValue) ?? {}) as Record<string, unknown>,
    );

    const shape: IImageAnnotationShape = { points, ..._extraProps };

    shapeSelectionArgs = undefined;
    resetPending();
    addAnnotation(shape, type, category, properties);
  }

  function onShapeSelection(
    type: string,
    _points: Point[] = [],
    extraProps?: Record<string, unknown>,
    selectedId?: string,
  ) {
    if (!editable || isNoteMode) return;

    let points = $state.snapshot(_points) as Point[];

    // If selectedId is provided, this is a shape edit on an existing annotation.
    if (selectedId) {
      const ann = data.annotations?.items.find((a) => a.id === selectedId);
      if (!ann || annotation.isLocked(ann)) return;

      const shapeType = ann.shape_type ?? type;
      const updatedShape: IImageAnnotationShape = { points, ...extraProps };
      getDriver().command.call("idah-image:annotation.update", {
        annotation: ann,
        shape_type: shapeType,
        shape_args: updatedShape,
      });
      return;
    }

    let annotation_category_from = $state.snapshot(pendingCategory);
    const annotation_properties_from = cleanForWrite(
      type,
      annotation_category_from ?? "",
      ($state.snapshot(pendingValue) ?? {}) as Record<string, unknown>,
    );

    const shape: IImageAnnotationShape = { points, ...extraProps };

    if (
      getDriver().config[type]?.values.some((v) => v.id == annotation_category_from) &&
      requiredFullfilled(
        annotation_properties_from,
        getDriver().getFilteredConfig(type, {
          category: annotation_category_from,
          properties: annotation_properties_from,
        })?.properties,
      )
    ) {
      shapeSelectionArgs = undefined;
      resetPending();
      addAnnotation(shape, type, annotation_category_from, annotation_properties_from);
    } else {
      shapeSelectionArgs = [type, _points, extraProps];
      // Keep pendingValue so the popover shows the selected category
      showPopOver = true;
    }
  }

  function updateAnnotationValue(ann: IImageAnnotationRecord, category?: string, properties?: AnnotationAttributes) {
    if (!editable) return;
    if (ann && annotation.isLocked(ann)) return;

    getDriver().command.call("idah-image:annotation.update", { annotation: ann, category, properties });
  }

  // The entry:root annotation for this entry, derived reactively from the live
  // store (never a stale singleton) so the Tagging tab always reflects reality.
  let entryRootAnnotation = $derived<IImageAnnotationRecord | undefined>(
    data.annotations?.items.find((a) => a.shape_type === ENTRY_ROOT) as IImageAnnotationRecord | undefined,
  );

  /** Set the whole entry tagging (entry:root. Uniqueness is enforced client-side:
   *  at most one entry:root annotation may exist per entry — creating a second
   *  one updates the existing record instead of duplicating. Returns whether the
   *  change was persisted (false when a required field is missing). */
  function onEntryRootChange(value: IImageAnnotationValue): boolean {
    if (!editable) return false;
    if (!value.category) return false;
    // Drop the values the configuration no longer has before validating.
    const cleaned = cleanForWrite(ENTRY_ROOT, value.category, (value.properties ?? {}) as Record<string, unknown>);
    const cleanedValue = { ...value, properties: cleaned };
    // Only create/update when the category + required properties are valid.
    const properties =
      getDriver().getFilteredConfig(ENTRY_ROOT, cleanedValue as unknown as Record<string, unknown>)?.properties ?? [];
    if (!requiredFullfilled(cleaned, properties)) return false;
    const items = (data.annotations?.items ?? []) as unknown as IImageAnnotationRecord[];
    const resolution = resolveEntryRoot(items, cleanedValue);
    if (resolution.action === "update") {
      updateAnnotationValue(resolution.existing, value.category, cleaned);
    } else if (resolution.action === "create") {
      addAnnotation({} as IImageAnnotationShape, ENTRY_ROOT, value.category, cleaned);
    }
    return true;
  }

  /** Delete the entry:root annotation for this entry. */
  function onDeleteEntryRoot() {
    if (!editable) return;
    const existing = entryRootAnnotation;
    if (existing) {
      showConfirmDeleteAnnotationsDialog({
        count: 1,
        title: "Delete Image Tag",
        description: "Are you sure you want to delete the image tag for this entry?",
        onConfirm: () => {
          getDriver().command.call("idah-image:annotation.delete", { annotationId: existing.id });
        },
      });
    }
  }

  function selectAnnotation(annotation?: IImageAnnotationRecord) {
    if (annotation) {
      selection.selectAnnotation(annotation as any);
    } else {
      selection.deselect();
    }
  }

  // Derive viewport annotations from the global store. Non-drawable records
  // (entry:root) are excluded so they never render on canvas, appear in the
  // annotation sidebar, or reach the timeline.
  let viewportAnnotations = $derived.by<IImageAnnotationRecord[]>(() => {
    const raw = (data.annotations?.items ?? []).filter((ann) => !NON_DRAWABLE_SHAPE_TYPES.has(ann.shape_type));
    return raw.map((ann) => ({
      id: ann.id,
      shape_type: ann.shape_type,
      shape_args: ann.shape_args as IImageAnnotationShape,
      category: ann.category || "null",
      properties: ann.properties ?? {},
      metadata: ann.metadata ?? {},
      synced: ann.synced ?? true,
    })) as IImageAnnotationRecord[];
  });

  let annotations_promise: Promise<IImageAnnotationRecord[]> = $derived.by(() => {
    if (!data.annotations) return new Promise(() => {});
    return Promise.resolve(viewportAnnotations);
  });

  function showNewNotePopup(params: OnAddNewNoteParams) {
    const { anchorType, position, annotationId, screenX, screenY } = params;
    const driver = getDriver();
    driver.notes.requestCreateNote({
      anchor_type: anchorType,
      annotation_id: annotationId ?? null,
      position,
    });
    // Report the screen position so the core overlay opens at the click point.
    driver.notes.reportNotePosition({ noteId: null, x: screenX, y: screenY });
  }

  async function reSelectCategory(reselectedCategoryId: string) {
    // onEditValue handles the update for both selAnnotation and selGroup cases.
    // Pass the selected annotation's shape type: viewport.mode is the active
    // tool, not the annotation's shape type, so cleaning against it would find
    // no config and leave the values the new category hides in place.
    onEditValue(reselectedCategoryId, selAnnotation?.shape_type ?? mode);
  }
</script>

<div bind:this={workspaceEl} class="relative flex h-full w-full flex-col">
  <Popover
    open={showPopOver}
    onOpenChange={(open: boolean) => {
      if (!open && showPopOver) {
        handlePopoverCancel(shapeSelectionArgs, {
          resetPending,
          clearShapeSelectionArgs: () => {
            shapeSelectionArgs = undefined;
          },
          setShowPopOver: (v) => {
            showPopOver = v;
          },
          selectAnnotation: () => {
            selectAnnotation();
          },
        });
      }
      showPopOver = open;
    }}
  >
    <PopoverTrigger></PopoverTrigger>

    <PopoverContent
      class="min-w-80 p-0"
      onkeydown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          if (canConfirm && shapeSelectionArgs) {
            showPopOver = false;
            confirmCreateAnnotation(...shapeSelectionArgs);
          }
        }
      }}
    >
      <div class="h-auto max-h-86 overflow-y-auto p-2">
        {#if pendingCategory}
          <SelectionPanel
            selectedCategory={pendingCategory}
            {annotationValue}
            onSelectCategory={(selectedCategory) => {
              if (!selectedCategory) selectAnnotation();
              onEditValue(selectedCategory, shapeSelectionArgs?.[0] ?? mode);
            }}
            onEditValue={(value, propertyId) =>
              value &&
              onEditValue(
                value.category as string | undefined,
                shapeSelectionArgs?.[0] ?? mode,
                value.properties,
                propertyId,
              )}
            disabled={false}
          />
        {:else if showPopOver}
          <AnnotationSidebar
            view="popover"
            class="rounded-t-lg"
            db={data.annotations}
            items={viewportAnnotations}
            {annotationValue}
            {onEditValue}
            onSelectAnnotation={selectAnnotation}
            onDeleteAnnotation={deleteAnnotation}
          />
        {/if}
      </div>

      <div class=" flex justify-end gap-2 p-2">
        <Button
          size="sm"
          variant="outline"
          onclick={() => {
            showPopOver = false;
            handlePopoverCancel(shapeSelectionArgs, {
              resetPending,
              clearShapeSelectionArgs: () => {
                shapeSelectionArgs = undefined;
              },
              setShowPopOver: (v) => {
                showPopOver = v;
              },
              selectAnnotation: () => {
                selectAnnotation();
              },
            });
          }}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          onclick={() => {
            if (shapeSelectionArgs && pendingCategory) {
              showPopOver = false;
              confirmCreateAnnotation(...shapeSelectionArgs);
            }
          }}
          disabled={!canConfirm}
        >
          Confirm
        </Button>
      </div>
    </PopoverContent>
  </Popover>

  <div id="plugin::idah-image" class="flex min-h-0 w-full flex-1">
    <ResizablePaneGroup direction="vertical">
      <ResizablePane defaultSize={60} minSize={15}>
        <ResizablePaneGroup direction="horizontal">
          <ResizablePane minSize={14} defaultSize={annotationSidebarResizablePercentage} maxSize={20}>
            <AnnotationSidebar
              view="sidebar"
              db={data.annotations}
              items={viewportAnnotations}
              {annotationValue}
              {onEditValue}
              onSelectAnnotation={selectAnnotation}
              onDeleteAnnotation={deleteAnnotation}
            />
          </ResizablePane>

          <!--
            NOTE: Can not resize annotation sidebar,
            as it will affect the note overlay and svg overlay
            <ResizableHandle withHandle />
          -->

          <ResizablePane defaultSize={75}>
            <section id="image-section" class="flex h-full w-full flex-1">
              {#if mediaInfo}
                <ShapesContainer
                  bind:this={overlay}
                  {annotations_promise}
                  {pendingAnnotation}
                  {categoryColor}
                  onSelectAnnotation={selectAnnotation}
                  onSelection={onShapeSelection}
                  onAddNewNote={showNewNotePopup}
                >
                  <!-- container context ?-->
                  <Image bind:element={image_container} src={mediaUrl}></Image>
                </ShapesContainer>
              {/if}

              <PropertiesSidebar
                {annotationId}
                {annotationValue}
                {onEditValue}
                onReSelectCategory={reSelectCategory}
                {entryRootAnnotation}
                {onEntryRootChange}
                {onDeleteEntryRoot}
              />
            </section>
          </ResizablePane>
        </ResizablePaneGroup>
      </ResizablePane>
    </ResizablePaneGroup>
  </div>

  <!-- Floating tool panel: shell owns the chrome + visibility; tools inject contents via toolPanel -->
  <FloatingToolPanel containerEl={workspaceEl} />
</div>

<DebugConsole />
<ContextMenu />
<ConfirmDialog />
<Toaster />

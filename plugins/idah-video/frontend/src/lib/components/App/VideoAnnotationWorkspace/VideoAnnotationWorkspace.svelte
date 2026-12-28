<script lang="ts">
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";

  import { Button } from "$lib/components/ui/Button";
  import { Popover, PopoverContent, PopoverTrigger } from "$lib/components/ui/Popover";
  import { ResizableHandle, ResizablePane, ResizablePaneGroup } from "$lib/components/ui/Resizable";

  import { createPropertyDraft, updatePropertyDraft } from "$lib/utils/property-defaults";
  import { resolveEntryRoot, resolveFrame } from "$lib/utils/tagging-annotations";
  import {
    findClosestAnnotationInGroup,
    groupAnnotations,
  } from "$lib/components/App/VideoAnnotationWorkspace/utils/group-annotation.svelte";
  import { data } from "$lib/state/data.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { syncStatus } from "$lib/state/driver.svelte";
  import { entryRoot } from "$lib/state/entry-root.svelte";
  import { media } from "$lib/state/media.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { BOUNDING_BOX_MODE, POLYGON_MODE, viewport } from "$lib/state/viewport.svelte";
  import { annotation } from "$lib/state/annotation.svelte";
  import { categoryPicker } from "$lib/state/category-picker";
  import {
    VIDEO_BOUNDING_BOX as IDAH_VIDEO_BOUNDING_BOX,
    VIDEO_POLYGON as IDAH_VIDEO_POLYGON,
    ENTRY_ROOT,
    VIDEO_FRAME,
    NON_DRAWABLE_SHAPE_TYPES,
  } from "$lib/types";

  import BottomPanel from "$lib/components/App/BottomPanel/BottomPanel.svelte";
  import AnnotationSidebar from "$lib/components/App/CategorySelector/AnnotationCategorySelector.svelte";
  import PropertiesSidebar from "$lib/components/App/CategorySelector/PropertiesCategorySelector.svelte";
  import ContextMenu from "$lib/components/App/ContextMenu/ContextMenu.svelte";
  import DebugConsole from "$lib/components/App/DebugConsole.svelte";
  import SelectionPanel from "$lib/components/App/SelectionPanel/SelectionPanel.svelte";
  import { requiredFullfilled } from "$lib/components/App/SelectionPanel";
  import { cleanProperties, cleanNoticeText } from "$lib/utils/clean-properties";
  import { showToast } from "$lib/components/ui/Toast/index.svelte";
  import ShapesContainer from "$lib/components/App/Viewport/Shapes/ShapesContainer.svelte";
  import Video from "$lib/components/App/Viewport/Video.svelte";
  import VideoCanvas from "$lib/components/App/Viewport/VideoCanvas.svelte";
  import ConfirmDialog from "$lib/components/App/ConfirmDialog/ConfirmDialog.svelte";
  import { showConfirmDeleteAnnotationsDialog } from "$lib/components/App/ConfirmDialog/confirm-delete";
  import { draft as polygonDraft } from "$lib/commands/annotation/polygon.add_point.svelte";

  import type {
    IVideoAnnotationRecord,
    IVideoAnnotationShape,
    IVideoFrameSelection,
    IVideoAnnotationValue,
  } from "$lib/types";
  import type { Point } from "$lib/utils/math/point";

  // Local type aliases for V1-compatible annotation shapes/values
  type AnnotationShape = Record<string, unknown> & {
    type: string;
    start?: number;
    end?: number;
    frames?: IVideoFrameSelection[];
  };
  type AnnotationAttributes = Record<string, unknown>;
  interface AnnotationGroup<T> {
    groupId: string;
    annotations: T[];
  }

  // Local derived aliases for V2 state
  let mode = $derived(viewport.mode);
  let selAnnotation = $derived(
    selection.value?.type === "annotation" ? (selection.value as any).annotation : undefined,
  );
  let selGroup = $derived(selection.value?.type === "group" ? selection.value : undefined);

  // Variables
  const editableWorkflowSteps = ["annotate", "review"];

  let mediaUrl = $derived(media.url);
  let workflowStep = $derived(getDriver().workflowStep);
  let mediaInfo: { meta: Record<string, unknown> } | undefined = $state(undefined);
  let editable = $derived<boolean>(editableWorkflowSteps.includes(workflowStep) && !viewport.isReviewWorkspace);
  let isNoteMode = $derived(mode === "note");

  let player: Video | undefined = $state();
  let player_container: HTMLDivElement | undefined = $state();
  let canvasElement: HTMLCanvasElement | undefined = $state();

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

  let length = $state(0);

  let overlay: ShapesContainer | undefined = $state();
  let showPopOver = $state(false);

  /** Pending annotation (shape + value) waiting for category confirmation. */
  let pendingAnnotation = $derived.by<IVideoAnnotationRecord | undefined>(() => {
    if (!shapeSelectionArgs) return undefined;
    const [type, frame, points, angle] = shapeSelectionArgs;
    let shape: AnnotationShape = { type };
    switch (type) {
      case IDAH_VIDEO_BOUNDING_BOX:
        shape = { ...shape, start: frame, end: frame, frames: [{ frame, angle, points }] };
        break;
      case IDAH_VIDEO_POLYGON:
        shape = { ...shape, start: frame, end: frame, frames: [{ frame, points, angle: 0 }] };
        break;
      default:
        return undefined;
    }
    const { type: _t, ...shapeArgs } = shape;
    return {
      id: "pending",
      shape_type: type,
      shape_args: shapeArgs as IVideoAnnotationShape,
      category: pendingCategory,
      properties: { ...pendingValue },
      metadata: {},
      synced: true,
    } as unknown as IVideoAnnotationRecord;
  });

  /** Category color for the create-shape previews. */
  let categoryColor = $derived.by<string | undefined>(() => {
    if (!pendingCategory) return undefined;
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

    getDriver().setMode(viewportMode);

    // Reset pendingValue when getting out of drawing modes,
    // to avoid stale pendingValue when user switches back to drawing mode later
    if (viewportMode !== BOUNDING_BOX_MODE && viewportMode !== POLYGON_MODE) {
      resetPending();
    }

    // Deselect group or annotation when switching to drawing modes
    if (viewport.isCreationMode) selection.deselect();
  });

  onMount(async () => {
    const driver = getDriver();
    const meta = driver.media.meta;
    mediaInfo = { meta };

    const totalFrames = Math.floor((meta.duration as number) * (meta.fps as number));
    length = totalFrames;
    viewport.timeline.range.startRange = 0;
    viewport.timeline.range.endRange = totalFrames;
    viewport.video.goToFrame(0);

    // annotations are now derived from the global data store
    // The store is already preloaded in initDataStores()

    // Find entry-root annotation from the global store
    const entryRootAnnotation = (data.annotations?.items ?? []).find((ann) => ann.shape_type === "entry:root");
    if (entryRootAnnotation) entryRoot.value = entryRootAnnotation;
  });

  function seekToFrame(frame: number) {
    player?.seekToFrame(frame);
  }

  async function addAnnotation(shape: AnnotationShape, category?: string, properties: AnnotationAttributes = {}) {
    if (!editable) return;

    const { type, start, end, frames } = shape;
    const videoShape: IVideoAnnotationShape = {
      start: start!,
      end: end!,
      frames: frames as IVideoFrameSelection[],
    };

    getDriver().command.call("idah-video:annotation.add", {
      shape: videoShape,
      shape_type: type,
      category,
      properties,
    });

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
    getDriver().command.call("idah-video:annotation.delete", { annotationId });
  }

  async function addSelection(id: string, selection: IVideoFrameSelection) {
    if (!editable) return;

    getDriver().command.call("idah-video:annotation.keyframe.add", { annotationId: id, selection });
  }

  async function deleteSelection(annotationId: string, frame: number) {
    if (!editable) return;

    getDriver().command.call("idah-video:annotation.keyframe.delete", { annotationId, frame });
  }

  function deleteAnnotation(annotation: IVideoAnnotationRecord, frame?: number) {
    if (!editable) return;

    if (frame != undefined) {
      deleteSelection(annotation.metadata!.id as string, frame);
    } else {
      removeAnnotation(annotation.metadata!.id as string);
    }
  }

  let shapeSelectionArgs:
    | [type: string, frame: number, _points: Point[], angle: number, selectedId?: string]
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

    const isDraft = !selAnnotation && !selGroup;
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
        addAnnotation({ type: valueMode }, category, $state.snapshot(effectiveProperties));
    } else if (selAnnotation) {
      selection.selectAnnotation({ ...selAnnotation, category, properties: effectiveProperties } as any);
      if (requirementFullfilled)
        updateAnnotationValue($state.snapshot(selAnnotation), category, $state.snapshot(effectiveProperties));
    } else if (selGroup) {
      // Update category for all annotations in the group
      getDriver().command.call("idah-video:annotation.update-group-category", {
        groupId: selGroup.groupId,
        categoryIdToBeUpdate: category,
      });
    } else if (valueMode === VIDEO_FRAME) {
      // Frame tagging creation: route through the same onShapeSelection flow as
      // shaped annotations (builds the shape, opens the popover when required
      // properties are missing, creates otherwise).
      pendingCategory = category;
      pendingValue = effectiveProperties;
      onShapeSelection(VIDEO_FRAME, viewport.video.currentFrame.value);
    } else if (valueMode !== ENTRY_ROOT) {
      // Sidebar category click: store category and enter drawing mode
      pendingCategory = category;
      pendingValue = effectiveProperties;
      viewport.mode = valueMode;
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
  function confirmCreateAnnotation(
    type: string,
    frame: number,
    _points: Point[] = [],
    angle: number = 0,
    _selectedId?: string,
  ) {
    if (!editable || isNoteMode) return;

    let points = $state.snapshot(_points) as Point[];
    const category = pendingCategory;
    const attributes = cleanForWrite(
      type,
      category ?? "",
      ($state.snapshot(pendingValue) ?? {}) as Record<string, unknown>,
    );

    let shape: AnnotationShape = { type };
    switch (type) {
      case "default":
        break;
      case IDAH_VIDEO_BOUNDING_BOX:
        shape = { ...shape, start: frame, end: frame, frames: [{ frame, angle, points }] };
        break;
      case IDAH_VIDEO_POLYGON:
        shape = { ...shape, start: frame, end: frame, frames: [{ frame, points, angle: 0 }] };
        break;
      case VIDEO_FRAME:
        shape = { ...shape, start: frame, end: frame, frames: [] };
        break;
      case ENTRY_ROOT:
        shape = entryRootFullRangeShape();
        break;
      default:
        throw `unhandled type ${type}`;
    }

    shapeSelectionArgs = undefined;
    resetPending();
    addAnnotation(shape, category, attributes);
  }

  function onShapeSelection(
    type: string,
    frame: number,
    _points: Point[] = [],
    angle: number = 0,
    selectedId?: string,
  ) {
    if (!editable || isNoteMode) return;

    let points = $state.snapshot(_points) as Point[];
    if (!selectedId) {
      const annotation_category_from = $state.snapshot(pendingCategory);
      const annotation_properties_from = cleanForWrite(
        type,
        annotation_category_from ?? "",
        ($state.snapshot(pendingValue) ?? {}) as Record<string, unknown>,
      );

      // todo proper validation
      let shape: AnnotationShape = { type };
      switch (type) {
        case "default":
          break;
        case IDAH_VIDEO_BOUNDING_BOX:
          shape = {
            ...shape,
            start: frame,
            end: frame,
            frames: [{ frame, angle, points }],
          };
          break;
        case IDAH_VIDEO_POLYGON:
          shape = {
            ...shape,
            start: frame,
            end: frame,
            frames: [{ frame, points, angle: 0 }],
          };
          break;
        case VIDEO_FRAME:
          shape = {
            ...shape,
            start: frame,
            end: frame,
            frames: [],
          };
          break;
        case ENTRY_ROOT:
          shape = entryRootFullRangeShape();
          break;
        default:
          throw `unhandled type ${type}`;
      }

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
        addAnnotation(shape, annotation_category_from, annotation_properties_from);
      } else {
        shapeSelectionArgs = [type, frame, _points, angle, selectedId];
        // Keep pendingValue so the popover shows the selected category
        showPopOver = true;
      }
    } else {
      addSelection(selectedId, { frame, angle, points });
    }
  }

  function updateAnnotationValue(ann: IVideoAnnotationRecord, category?: string, properties?: AnnotationAttributes) {
    if (!editable) return;
    if (ann && annotation.isLocked(ann)) return;

    getDriver().command.call("idah-video:annotation.update", { annotation: ann, category, properties });
  }

  /** Full-length frame range for the entry:root annotation so it survives the
   *  store's windowed range-fetch (shape.start <= rangeEnd && shape.end >= rangeStart)
   *  regardless of which window is loaded. Without it, an entry:root record with
   *  undefined start/end would be dropped outside certain windows. */
  function entryRootFullRangeShape(): AnnotationShape {
    return { type: ENTRY_ROOT, start: 0, end: Math.max(length - 1, 0), frames: [] };
  }

  // The entry:root annotation for this entry, derived reactively from the live
  // store (never a stale singleton) so the Tagging tab always reflects reality.
  let entryRootAnnotation = $derived<IVideoAnnotationRecord | undefined>(
    data.annotations?.items.find((a) => a.shape_type === ENTRY_ROOT) as IVideoAnnotationRecord | undefined,
  );

  // All idah-video:frame annotations for the CURRENT frame (one per category),
  // derived reactively so it tracks the user scrubbing the timeline with no manual sync.
  let currentFrameAnnotations = $derived.by<IVideoAnnotationRecord[]>(() => {
    if (!data.annotations) return [];
    const frame = viewport.video.currentFrame.value;
    return (data.annotations.items as unknown as IVideoAnnotationRecord[]).filter(
      (a) => a.shape_type === VIDEO_FRAME && a.shape_args.start === frame && a.shape_args.end === frame,
    );
  });

  // All idah-video:frame annotations for this entry, unfiltered by workspace
  // mode (frame tagging is an annotate-time feature, not review-only). Feeds the
  // pinned Tagging row in the Timeline.
  let frameAnnotations = $derived.by<IVideoAnnotationRecord[]>(() => {
    if (!data.annotations) return [];
    return (data.annotations.items as unknown as IVideoAnnotationRecord[])
      .filter((a) => a.shape_type === VIDEO_FRAME)
      .sort((a, b) => a.shape_args.start - b.shape_args.start);
  });

  // Frame tagging config (values + properties) for the create popover.
  /** Set the whole entry tagging (entry:root. Uniqueness is enforced client-side:
   *  at most one entry:root annotation may exist per entry — creating a second
   *  one updates the existing record instead of duplicating. Returns whether the
   *  change was persisted (false when a required field is missing). */
  function onEntryRootChange(value: IVideoAnnotationValue): boolean {
    if (!editable) return false;
    if (!value.category) return false;
    // Drop the values the configuration no longer has before validating.
    const cleaned = cleanForWrite(ENTRY_ROOT, value.category, (value.properties ?? {}) as Record<string, unknown>);
    const cleanedValue = { ...value, properties: cleaned };
    // Only create/update when the category + required properties are valid.
    const properties =
      getDriver().getFilteredConfig(ENTRY_ROOT, cleanedValue as unknown as Record<string, unknown>)?.properties ?? [];
    if (!requiredFullfilled(cleaned, properties)) return false;
    const items = (data.annotations?.items ?? []) as unknown as IVideoAnnotationRecord[];
    const resolution = resolveEntryRoot(items, cleanedValue);
    if (resolution.action === "update") {
      updateAnnotationValue(resolution.existing, value.category, cleaned);
    } else if (resolution.action === "create") {
      addAnnotation(entryRootFullRangeShape(), value.category, cleaned);
    }
    return true;
  }

  /** Create a frame annotation from the given value. Uniqueness is enforced client-side
   *  per (frame, category): at most one frame annotation per category per frame.
   *  Returns whether the change was persisted (false when a required field is missing). */
  function onFrameCreate(value: IVideoAnnotationValue): boolean {
    if (!editable) return false;
    if (!value.category) return false;
    // Drop the values the configuration no longer has before validating.
    const cleaned = cleanForWrite(VIDEO_FRAME, value.category, (value.properties ?? {}) as Record<string, unknown>);
    const cleanedValue = { ...value, properties: cleaned };
    // Only create/update when the category + required properties are valid.
    const properties =
      getDriver().getFilteredConfig(VIDEO_FRAME, cleanedValue as unknown as Record<string, unknown>)?.properties ?? [];
    if (!requiredFullfilled(cleaned, properties)) return false;
    const frame = viewport.video.currentFrame.value;
    const items = (data.annotations?.items ?? []) as unknown as IVideoAnnotationRecord[];
    const resolution = resolveFrame(items, frame, value.category, cleanedValue);
    if (resolution.action === "update") {
      updateAnnotationValue(resolution.existing, value.category, cleaned);
    } else if (resolution.action === "create") {
      addAnnotation({ type: VIDEO_FRAME, start: frame, end: frame, frames: [] }, value.category, cleaned);
    }
    return true;
  }

  /** Update an existing idah-video:frame tagging record. Returns whether the change
   *  was persisted (false when a required field is missing). */
  function onFrameUpdate(ann: IVideoAnnotationRecord, value: IVideoAnnotationValue): boolean {
    if (!editable) return false;
    // Drop the values the configuration no longer has before validating.
    const cleaned = cleanForWrite(VIDEO_FRAME, value.category ?? "", (value.properties ?? {}) as Record<string, unknown>);
    const cleanedValue = { ...value, properties: cleaned };
    // Editing must satisfy the same required-field gate as creation.
    const properties =
      getDriver().getFilteredConfig(VIDEO_FRAME, cleanedValue as unknown as Record<string, unknown>)?.properties ?? [];
    if (!requiredFullfilled(cleaned, properties)) return false;
    updateAnnotationValue(ann, value.category, cleaned);
    return true;
  }

  /** Delete the entry:root annotation for this entry. */
  function onDeleteEntryRoot() {
    if (!editable) return;
    const existing = entryRootAnnotation;
    if (existing) {
      showConfirmDeleteAnnotationsDialog({
        count: 1,
        type: "tag",
        title: "Delete video tag",
        description: "Are you sure you want to delete the video tag for this entry?",
        onConfirm: () => {
          getDriver().command.call("idah-video:annotation.delete", { annotationId: existing.id });
        },
      });
    }
  }

  /** Delete a specific idah-video:frame tagging annotation. */
  function onDeleteFrame(ann: IVideoAnnotationRecord) {
    if (!editable) return;
    showConfirmDeleteAnnotationsDialog({
      count: 1,
      type: "tag",
      title: "Delete Frame Tag",
      description: "Are you sure you want to delete this Frame Tag?",
      onConfirm: () => {
        getDriver().command.call("idah-video:annotation.delete", { annotationId: ann.id });
      },
    });
  }

  function selectAnnotation(annotation?: IVideoAnnotationRecord) {
    if (annotation) {
      selection.selectAnnotation(annotation as any);
    } else {
      selection.deselect();
    }
  }

  function selectClosestAnnotation(annotationGroup: AnnotationGroup<IVideoAnnotationRecord>, frame: number) {
    const closestAnnotation = findClosestAnnotationInGroup({
      annotationGroup,
      frame,
    });
    selectAnnotation(closestAnnotation);

    return closestAnnotation;
  }

  function setAnnotationFrame(frame: number) {
    if (!selGroup) return;

    const annotationGroups = groupAnnotations(viewportAnnotations);

    // Find the annotation group to get all annotations in the group
    const newSelectedAnnotationGroup = annotationGroups.find((group) => group.groupId === selGroup?.groupId);

    if (newSelectedAnnotationGroup) {
      const closestAnnotation = findClosestAnnotationInGroup({
        annotationGroup: newSelectedAnnotationGroup,
        frame: frame,
      });

      if (closestAnnotation.metadata!.id === selAnnotation?.metadata?.id) {
        return;
      }

      selection.selectAnnotation(closestAnnotation as any);
      selection.selectGroup(newSelectedAnnotationGroup.groupId);
    }
  }

  // Derive viewport annotations from the global store. Non-drawable records
  // (entry:root / idah-video:frame) are excluded so they never render on canvas,
  // appear in the annotation sidebar, or reach the per-shape timeline tracks.
  let viewportAnnotations = $derived.by<IVideoAnnotationRecord[]>(() => {
    const raw = (data.annotations?.items ?? []).filter((ann) => !NON_DRAWABLE_SHAPE_TYPES.has(ann.shape_type));
    return raw.map((ann) => ({
      id: ann.id,
      shape_type: ann.shape_type,
      shape_args: ann.shape_args as IVideoAnnotationShape,
      category: ann.category || "null",
      properties: ann.properties ?? {},
      metadata: ann.metadata ?? {},
      synced: ann.synced ?? true,
    })) as IVideoAnnotationRecord[];
  });

  let annotations_promise: Promise<IVideoAnnotationRecord[]> = $derived.by(() => {
    if (!data.annotations) return new Promise(() => {});
    return Promise.resolve(viewportAnnotations);
  });

  function showNewNotePopup(params: {
    anchorType: "entry" | "annotation";
    position?: Record<string, unknown>;
    annotationId?: string | null;
    screenX?: number;
    screenY?: number;
  }) {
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
    // no config and leave the values the new category hides in place. A group
    // has no single shape type; its command cleans each annotation instead.
    onEditValue(reselectedCategoryId, selAnnotation?.shape_type ?? mode);
  }
</script>

<div class="relative flex h-full w-full flex-col">
  <Popover
    open={showPopOver}
    onOpenChange={(open: boolean) => {
      if (!open && showPopOver) {
        // Popover closed via Escape/click-outside — restore drawing state
        resetPending();
        const args = shapeSelectionArgs;
        shapeSelectionArgs = undefined;
        if (args) {
          const [type, , points] = args;
          if (type === IDAH_VIDEO_POLYGON) {
            polygonDraft.points = points;
            viewport.mode = POLYGON_MODE;
          }
        }
        selectAnnotation();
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
          if (!canConfirm) return;
          if (shapeSelectionArgs) {
            showPopOver = false;
            confirmCreateAnnotation(...shapeSelectionArgs);
          }
        }
      }}
    >
      <div class="h-auto max-h-86 overflow-y-auto p-2">
        {#if pendingCategory || shapeSelectionArgs?.[0] === VIDEO_FRAME}
          <SelectionPanel
            selectedCategory={pendingCategory ?? ""}
            {annotationValue}
            shapeTypeOverride={shapeSelectionArgs?.[0]}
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
            onSelectAnnotationGroup={() => {}}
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
            resetPending();
            const args = shapeSelectionArgs;
            shapeSelectionArgs = undefined;
            if (args) {
              const [type, , points] = args;
              if (type === IDAH_VIDEO_POLYGON) {
                polygonDraft.points = points;
                viewport.mode = POLYGON_MODE;
              }
            }
            selectAnnotation();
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

  <div id="plugin::idah-video" class="flex min-h-0 w-full flex-1">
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
              onSelectAnnotationGroup={(annotationGroup) =>
                selectClosestAnnotation(annotationGroup, viewport.video.currentFrame.value)}
              onDeleteAnnotation={deleteAnnotation}
            />
          </ResizablePane>

          <!--
            NOTE: Can not resize annotation sidebar,
            as it will affect the note overlay and svg overlay
            <ResizableHandle withHandle />
          -->

          <ResizablePane defaultSize={75}>
            <section id="video-section" class="relative flex h-full w-full flex-1">
              {#if mediaInfo}
                <!-- Hidden decode source outside the zoom transform; frames land on VideoCanvas below. -->
                <Video
                  bind:this={player}
                  canvas={canvasElement}
                  src={mediaUrl}
                  fps={mediaInfo.meta.fps as number}
                  onTogglePlay={(_isPlaying: boolean) => {}}
                  onResize={() => {
                    // video resized
                  }}
                  onFrameUpdate={(currentFrame: number) => {
                    setAnnotationFrame(currentFrame);
                  }}
                  onVolumeChange={(level: number, muted: boolean) => {
                    viewport.video.sound = { level: level, muted };
                  }}
                />

                <ShapesContainer
                  bind:this={overlay}
                  {annotations_promise}
                  frame={viewport.video.currentFrame.value}
                  {pendingAnnotation}
                  {categoryColor}
                  onSelectAnnotation={selectAnnotation}
                  onSelection={onShapeSelection}
                  onAddNewNote={showNewNotePopup}
                  onChangeFrame={seekToFrame}
                  isPlaying={viewport.video.status === "play"}
                >
                  <VideoCanvas bind:canvas={canvasElement} bind:element={player_container} />
                </ShapesContainer>
              {/if}

              <PropertiesSidebar
                {annotationId}
                {annotationValue}
                {onEditValue}
                onReSelectCategory={reSelectCategory}
                {entryRootAnnotation}
                {currentFrameAnnotations}
                currentFrame={viewport.video.currentFrame.value}
                {onEntryRootChange}
                {onFrameCreate}
                {onFrameUpdate}
                {onDeleteEntryRoot}
                {onDeleteFrame}
              />
            </section>
          </ResizablePane>
        </ResizablePaneGroup>
      </ResizablePane>

      <ResizableHandle withHandle />

      <ResizablePane defaultSize={25} minSize={20} maxSize={60}>
        <BottomPanel
          {viewportAnnotations}
          {length}
          bind:player
          volume={viewport.video.sound}
          {frameAnnotations}
          {entryRootAnnotation}
        />
      </ResizablePane>
    </ResizablePaneGroup>
  </div>
</div>

<DebugConsole />
<ContextMenu />
<ConfirmDialog />
<Toaster />

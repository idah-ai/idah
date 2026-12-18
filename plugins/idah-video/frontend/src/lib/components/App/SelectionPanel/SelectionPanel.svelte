<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import { resolveAnnotationLabel, trackReference } from "$lib/utils/label";
  import AnnotationsList from "$lib/components/App/SelectionPanel/_AnnotationsList.svelte";
  import SelectedAnnotationsList from "$lib/components/App/SelectionPanel/_SelectedAnnotationsList.svelte";
  import CreateMode from "$lib/components/App/SelectionPanel/_CreateMode.svelte";
  import EditMode from "$lib/components/App/SelectionPanel/_EditMode.svelte";
  import GroupEditMode from "$lib/components/App/SelectionPanel/_GroupEditMode.svelte";

  import { data } from "$lib/state/data.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { isEditable } from "$lib/state/editor.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { viewport } from "$lib/state/viewport.svelte";
  import { compareGroups } from "$lib/utils/annotation";
  import { NON_DRAWABLE_SHAPE_TYPES } from "$lib/types";

  import type { IConfigProperty } from "$idah/v2/types";
  import type { IVideoAnnotationRecord, IVideoAnnotationValue } from "$lib/types";

  type Props = {
    selectedCategory: string;
    annotationId?: string;
    annotationValue: IVideoAnnotationValue;
    onSelectCategory: (selectedCategoryId?: string) => void;
    onReSelectCategory?: (reselectedCategoryId: string) => void;
    onEditValue: (value?: IVideoAnnotationValue, propertyId?: string) => void;
    disabled: boolean;
    /** Override the shape type (defaults to viewport.mode when no selection). */
    shapeTypeOverride?: string;
  };

  let {
    selectedCategory,
    annotationId: _annotationId,
    annotationValue,
    onSelectCategory,
    onReSelectCategory,
    onEditValue,
    disabled,
    shapeTypeOverride,
  }: Props = $props();

  let effectiveDisabled = $derived(disabled || !isEditable());

  // -----------------------------------------------------------------------
  // Determine which shape type config to use based on selection state
  // -----------------------------------------------------------------------
  let sel = $derived(selection.value);

  let selectedGroupAnnotation = $derived.by<IVideoAnnotationRecord | undefined>(() => {
    if (sel?.type !== "group" || !data.annotations) return undefined;
    const items = data.annotations.items as unknown as IVideoAnnotationRecord[];
    return items.find((item) => (item.metadata?.group_id ?? item.id) === sel.groupId);
  });

  let selectedGroupCategory = $derived(
    selectedGroupAnnotation
      ? getDriver().config[selectedGroupAnnotation.shape_type]?.values?.find(
          (value) => value.id === selectedGroupAnnotation.category,
        )
      : undefined,
  );

  let isSingleGroupSelection = $derived(
    sel?.type === "group" && selection.selectedGroupIds.size === 1 && selection.selectedAnnotationIds.size === 0,
  );

  // A selected tagging annotation (entry:root / idah-video:frame) is never shown
  // in the Annotations tab — it's edited through the Tagging tab instead. Treat it
  // as no selection here so the annotations list renders rather than the tagging form.
  let isTaggingAnnotation = $derived(
    sel?.type === "annotation" && NON_DRAWABLE_SHAPE_TYPES.has(sel.annotation.shape_type ?? ""),
  );

  // The active shape type: from annotation, from group (via first annotation), from
  // the shapeTypeOverride prop, or from drawing mode.
  let shapeType = $derived.by<string | undefined>(() => {
    if (sel?.type === "annotation") return sel.annotation.shape_type as string;
    if (sel?.type === "group" && data.annotations) {
      const items = data.annotations.items as unknown as IVideoAnnotationRecord[];
      const groupAnn = items.find((a) => (a.metadata?.group_id ?? a.id) === sel.groupId);
      if (groupAnn) return groupAnn.shape_type as string;
    }
    return shapeTypeOverride ?? viewport.mode;
  });

  let config = $derived(
    shapeType
      ? getDriver().getFilteredConfig(shapeType, annotationValue as unknown as Record<string, unknown>)
      : undefined,
  );
  let configValues = $derived(config?.values ?? []);

  let category = $derived(
    isSingleGroupSelection ? selectedGroupCategory : configValues.find((c) => c.id == selectedCategory),
  );
  let properties = $derived(config?.properties ?? []);

  // Human-readable mode title from shape type
  let modeTitle = $derived.by(() => {
    if (!shapeType) return "";
    return shapeType
      .split(":")
      .reverse()[0]
      .split(/-|_/)
      .join(" ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  });

  // Display name for the selected single annotation or group (edit mode)
  let annotationDisplayName = $derived.by<string | undefined>(() => {
    if (sel?.type === "group") {
      return selectedGroupAnnotation
        ? trackReference(selectedGroupAnnotation, selectedGroupCategory?.label)
        : sel.groupId;
    }
    if (sel?.type !== "annotation") return undefined;
    return resolveAnnotationLabel(sel.annotation)?.text;
  });

  // -----------------------------------------------------------------------
  // Annotations on current frame (default mode, no selection),
  // sorted in the same group-by-group order as the timeline
  // -----------------------------------------------------------------------
  let currentFrame = $derived(viewport.video.currentFrame.value);
  let currentFrameAnnotations = $derived.by<IVideoAnnotationRecord[]>(() => {
    if (!data.annotations) return [];
    const items = data.annotations.items as unknown as IVideoAnnotationRecord[];
    const frame = currentFrame;

    const onFrame = items.filter(
      (ann) =>
        ann.shape_args.start <= frame && ann.shape_args.end >= frame && !NON_DRAWABLE_SHAPE_TYPES.has(ann.shape_type),
    );

    // Group by groupId for sorting (same as timeline's groupAnnotations + compareGroups)
    const map = new SvelteMap<string, IVideoAnnotationRecord[]>();
    for (const ann of onFrame) {
      const gid = ann.metadata?.group_id ?? ann.id;
      if (!map.has(gid)) map.set(gid, []);
      map.get(gid)!.push(ann);
    }

    const groups = Array.from(map.entries()).map(([groupId, anns]) => ({
      groupId,
      annotations: anns.sort((a, b) => a.shape_args.start - b.shape_args.start || a.shape_args.end - b.shape_args.end),
    }));
    groups.sort(compareGroups);

    // Flatten preserving group order
    const sorted: IVideoAnnotationRecord[] = [];
    for (const group of groups) {
      for (const ann of group.annotations) {
        sorted.push(ann);
      }
    }
    return sorted;
  });

  let showAnnotationsList = $derived(!shapeTypeOverride && (viewport.mode === "editor" || viewport.isReviewWorkspace));

  // -----------------------------------------------------------------------
  // Handlers
  // -----------------------------------------------------------------------
  function onValueChange(property: IConfigProperty, v: string | number | string[] | undefined | boolean) {
    const newValue = {
      ...annotationValue,
      properties: {
        ...(annotationValue.properties || {}),
        [property.id]: v,
      },
    };
    onEditValue(newValue, property.id);
  }

  function reselectCategory(reselectedCategoryId?: string) {
    if (reselectedCategoryId != undefined) onReSelectCategory?.(reselectedCategoryId);
  }
</script>

{#if (!sel || isTaggingAnnotation) && selection.selectedGroupIds.size === 0}
  <!-- Default mode: list of annotations on the current frame -->
  {#if showAnnotationsList}
    <AnnotationsList annotations={currentFrameAnnotations} {currentFrame} />
  {/if}

  <!-- Create mode: pick a category and fill properties for the shape being drawn -->
  {#if config}
    <CreateMode
      {modeTitle}
      {shapeType}
      {configValues}
      {category}
      {selectedCategory}
      {properties}
      {annotationValue}
      {onSelectCategory}
      {onValueChange}
      disabled={effectiveDisabled}
    />
  {/if}
{:else if isSingleGroupSelection}
  <!-- A single timeline group changes category for the group only; properties are per annotation. -->
  <GroupEditMode
    {modeTitle}
    {shapeType}
    {configValues}
    {category}
    selectedCategory={selectedGroupAnnotation?.category ?? ""}
    displayName={annotationDisplayName ?? ""}
    onReSelectCategory={reselectCategory}
    disabled={effectiveDisabled}
  />
{:else if selection.selectedAnnotationIds.size > 1 || selection.selectedGroupIds.size > 0}
  <!-- Group selections use category-only bulk editing; direct annotation selections also support properties. -->
  <SelectedAnnotationsList disabled={effectiveDisabled} />
{:else if sel?.type === "annotation"}
  <!-- Edit mode: edit a single selected annotation -->
  <EditMode
    {modeTitle}
    {shapeType}
    {configValues}
    {category}
    {selectedCategory}
    {properties}
    {annotationValue}
    displayName={annotationDisplayName}
    onReSelectCategory={reselectCategory}
    {onValueChange}
    disabled={effectiveDisabled}
  />
{/if}

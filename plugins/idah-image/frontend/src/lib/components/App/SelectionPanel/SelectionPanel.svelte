<script lang="ts">
  import AnnotationsList from "$lib/components/App/SelectionPanel/_AnnotationsList.svelte";
  import SelectedAnnotationsList from "$lib/components/App/SelectionPanel/_SelectedAnnotationsList.svelte";
  import CreateMode from "$lib/components/App/SelectionPanel/_CreateMode.svelte";
  import EditMode from "$lib/components/App/SelectionPanel/_EditMode.svelte";

  import { data } from "$lib/state/data.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { viewport } from "$lib/state/viewport.svelte";
  import { cleanNotice } from "$lib/state/clean-notice.svelte";
  import { cleanProperties } from "$lib/utils/clean-properties";
  import { DEFAULT_MODE, IMAGE_MASK, NON_DRAWABLE_SHAPE_TYPES } from "$lib/types";

  import type { IConfigProperty } from "$idah/v2/types";
  import type { IImageAnnotationRecord, IImageAnnotationValue } from "$lib/types";

  type Props = {
    selectedCategory: string;
    annotationId?: string;
    annotationValue: IImageAnnotationValue;
    onSelectCategory: (selectedCategoryId?: string) => void;
    onReSelectCategory?: (reselectedCategoryId: string) => void;
    onEditValue: (value?: IImageAnnotationValue) => void;
    disabled: boolean;
    /** Override the shape type (defaults to viewport.mode when no selection). */
    shapeTypeOverride?: string;
  };

  let {
    selectedCategory,
    annotationValue,
    onSelectCategory,
    onReSelectCategory,
    onEditValue,
    disabled,
    shapeTypeOverride,
  }: Props = $props();

  // -----------------------------------------------------------------------
  // Determine which shape type config to use based on selection state
  // -----------------------------------------------------------------------
  let sel = $derived(selection.value);

  // A selected tagging annotation (entry:root) is never shown in the Annotations
  // tab — it's edited through the Tagging tab instead. Treat it as no selection
  // here so the annotations list renders rather than the tagging form.
  let isTaggingAnnotation = $derived(
    sel && NON_DRAWABLE_SHAPE_TYPES.has((sel as any)?.shape_type ?? ""),
  );

  // The active shape type: from annotation, from the shapeTypeOverride prop, or from drawing mode
  let shapeType = $derived.by<string | undefined>(() => {
    if (sel) return (sel as any)?.shape_type as string;
    return shapeTypeOverride ?? viewport.mode;
  });

  let config = $derived(
    shapeType
      ? getDriver().getFilteredConfig(shapeType, annotationValue as unknown as Record<string, unknown>)
      : undefined,
  );
  let configValues = $derived(config?.values ?? []);

  let category = $derived(configValues.find((c) => c.id == selectedCategory));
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

  // All annotations on the current frame (default mode, no selection).
  // Non-drawable records (entry:root) are excluded — they are not drawable
  // shapesand are only ever created/edited through the Tagging tab.
  let currentFrameAnnotations = $derived.by<IImageAnnotationRecord[]>(() => {
    if (!data.annotations) return [];
    return (data.annotations.items as unknown as IImageAnnotationRecord[]).filter(
      (ann) => !NON_DRAWABLE_SHAPE_TYPES.has((ann as any)?.shape_type),
    );
  });

  let showAnnotationsList = $derived(
    (viewport.mode === DEFAULT_MODE || viewport.mode === "review") && currentFrameAnnotations.length > 0,
  );

  // Categories already used by existing mask annotations on this entry.
  // Used to disable them in the category picker — only one mask per category.
  let usedMaskCategories = $derived(
    new Set(
      currentFrameAnnotations
        .filter((a) => a.shape_type === IMAGE_MASK)
        .map((a) => a.category)
        .filter((c): c is string => Boolean(c)),
    ),
  );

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
    onEditValue(newValue);
  }

  function reselectCategory(reselectedCategoryId?: string) {
    if (reselectedCategoryId != undefined) onReSelectCategory?.(reselectedCategoryId);
  }

  // The values the configuration no longer has (hidden, unknown, wrong type or a
  // gone option) for the selected annotation. Drives the Clean button, which is
  // only shown when there is something to drop.
  let staleCount = $derived.by(() => {
    if (!sel || isTaggingAnnotation) return 0;
    try {
      return cleanProperties(
        getDriver(),
        shapeType ?? "",
        annotationValue.category ?? "",
        (annotationValue.properties ?? {}) as Record<string, unknown>,
      ).removed.length;
    } catch {
      return 0;
    }
  });

  /** Drop the values the configuration no longer has, without changing the
   *  category or a property. */
  function cleanStaleValues() {
    // Re-run the write with the current values: onEditValue cleans them first.
    onEditValue({ ...annotationValue });
  }
</script>

{#if cleanNotice.message || staleCount > 0}
  <div class="flex items-center gap-2 px-1 pb-2">
    {#if cleanNotice.message}
      <p class="text-amber-600 text-xs">{cleanNotice.message}</p>
    {/if}
    {#if staleCount > 0}
      <button
        type="button"
        class="text-muted-foreground hover:text-foreground ml-auto shrink-0 text-xs underline disabled:no-underline disabled:opacity-50"
        onclick={cleanStaleValues}
        {disabled}
        title="Remove values no longer in the configuration"
      >
        Clean
      </button>
    {/if}
  </div>
{/if}

{#if !sel || isTaggingAnnotation}
  <!-- Default mode: list of annotations on the current frame -->
  {#if showAnnotationsList}
    <AnnotationsList annotations={currentFrameAnnotations} />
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
      {disabled}
      {usedMaskCategories}
    />
  {/if}
{:else if selection.selectedAnnotationIds.size > 1}
  <!-- Multiple annotations selected: show a compact list of selected items -->
  <SelectedAnnotationsList {disabled} />
{:else}
  <!-- Edit mode: edit a single selected annotation -->
  <EditMode
    {modeTitle}
    {shapeType}
    {configValues}
    {category}
    {selectedCategory}
    {properties}
    {annotationValue}
    onReSelectCategory={reselectCategory}
    {onValueChange}
    {disabled}
    {usedMaskCategories}
  />
{/if}

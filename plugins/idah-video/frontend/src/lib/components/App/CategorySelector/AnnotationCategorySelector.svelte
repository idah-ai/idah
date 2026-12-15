<script lang="ts">
  import { CircleXIcon } from "@lucide/svelte";

  import InputField from "$lib/components/ui/Forms/fields/input/InputField.svelte";
  import Sidebar from "$lib/components/ui/Sidebar/Sidebar.svelte";
  import SidebarContent from "$lib/components/ui/Sidebar/SidebarContent.svelte";
  import SidebarHeader from "$lib/components/ui/Sidebar/SidebarHeader.svelte";

  import { cn } from "$lib/utils";

  import CategoryTree from "$lib/components/App/CategorySelector/_CategoryTree.svelte";
  import HistoryPanel from "$lib/components/App/CategorySelector/HistoryPanel.svelte";

  import { getDriver } from "$lib/state/driver.svelte";
  import { entryRoot } from "$lib/state/entry-root.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { viewport } from "$lib/state/viewport.svelte";
  import { categorySearch } from "$lib/state/category-search.svelte";
  import { history } from "$lib/state/history.svelte";

  import type { IConfigValue } from "$idah/v2/types";

  import type { AnnotationItem, DataStore } from "$lib/state/data.svelte";
  import { NON_DRAWABLE_SHAPE_TYPES, type IVideoAnnotationRecord, type IVideoAnnotationValue } from "$lib/types";

  // Props
  let {
    view,
    annotationValue,
    onEditValue,
    onSelectAnnotation,
    onSelectAnnotationGroup,
    onDeleteAnnotation,
    db,
    items,
    class: className,
  }: {
    view: "sidebar" | "popover";
    annotationValue: IVideoAnnotationValue;
    onEditValue: (category: string | undefined, mode: string) => void;
    onSelectAnnotation: (annotation?: IVideoAnnotationRecord) => void;
    onSelectAnnotationGroup: (annotationGroup: { groupId: string; annotations: IVideoAnnotationRecord[] }) => void;
    onDeleteAnnotation: (annotation: IVideoAnnotationRecord) => void;
    db?: DataStore<AnnotationItem> | null;
    items: IVideoAnnotationRecord[];
    class?: string | null;
  } = $props();

  // Variables
  let mode = $derived(viewport.mode);
  let selAnnotation = $derived(
    selection.value?.type === "annotation" ? (selection.value as any).annotation : undefined,
  );

  let tools = $derived(
    new Map<string, IConfigValue[]>(
      Object.entries(getDriver().config)
        .filter(([shapeType]) => !NON_DRAWABLE_SHAPE_TYPES.has(shapeType))
        .map(([shapeType, { values }]) => [shapeType, values]),
    ),
  );

  let popoverQuery = $state("");
  let query = $derived(view === "popover" ? popoverQuery : categorySearch.value);

  let debounceTimer: ReturnType<typeof setTimeout> | undefined;

  let filteredTools = $derived.by(() => {
    if (!query) return tools;

    const q = query.toLowerCase();
    const result = new Map<string, IConfigValue[]>();

    for (const [toolType, categories] of tools) {
      if (view === "popover" && toolType !== mode) continue;

      const matching = categories.filter(
        (cat) => cat.id.toLowerCase().includes(q) || cat.label?.toLowerCase().includes(q),
      );

      if (matching.length > 0) {
        result.set(toolType, matching);
      }
    }

    return result;
  });

  // Functions
  function categorySelection(shape_type: string, category?: string) {
    if (category) {
      selection.deselect();
      onSelectAnnotation();
      onEditValue(category, shape_type);
    } // else {
    //   onEditValue(
    //     Object.fromEntries(Object.entries(annotationValue).filter(([type, _]) => type == "categories")),
    //     mode,
    //   );
    // }
  }

  function searchCategory(e: Event) {
    const value = (e.currentTarget as HTMLInputElement).value;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => writeQuery(value), 200);
  }

  function writeQuery(value: string) {
    if (view === "popover") {
      popoverQuery = value;
    } else {
      categorySearch.value = value;
    }
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    // Prevent Enter in the popover search input from confirming the annotation.
    if (view === "popover" && event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
</script>

{#if view === "sidebar" && history.open}
  <HistoryPanel />
{:else}
  <Sidebar variant="inset" collapsible="none" class={cn(view === "sidebar" && "w-full", className)}>
    {#if tools.has(mode) || selAnnotation}
      <SidebarHeader onkeydown={handleSearchKeydown}>
        <InputField
          name={view === "popover" ? "input/plugin/creation-search" : "input/plugin/search"}
          placeholder="Search"
          value={query}
          oninput={searchCategory}
        >
          {#snippet suffixIcon()}
            {#if query}
              <CircleXIcon
                class="hover:cursor-pointer"
                onclick={() => {
                  clearTimeout(debounceTimer);
                  writeQuery("");
                }}
              />
            {/if}
          {/snippet}
        </InputField>
      </SidebarHeader>
    {/if}

    <SidebarContent>
      {#each filteredTools as [tool, categories] (tool)}
        {#if !filteredTools.has(mode) || (filteredTools.has(mode) && tool == mode) || mode == "entry:root"}
          <CategoryTree
            {view}
            {db}
            {items}
            modalityShape={tool}
            {categories}
            selectedCategory={tool == "entry:root" && !(tool == mode)
              ? entryRoot.value?.category
              : annotationValue.category}
            onSelectCategory={(selected) => categorySelection(tool, selected)}
            {onSelectAnnotationGroup}
            {onDeleteAnnotation}
          />
        {/if}
      {/each}
      {#if query && filteredTools.size === 0}
        <p class="text-muted-foreground px-2 py-4 text-center text-sm">No categories found.</p>
      {/if}
    </SidebarContent>
  </Sidebar>
{/if}

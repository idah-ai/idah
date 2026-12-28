<script lang="ts">
  import { untrack } from "svelte";
  import type { HTMLAttributes } from "svelte/elements";

  import Separator from "@/components/ui/separator/separator.svelte";
  import AnnotationHeaderBarActions from "./annotation-header-bar-actions.svelte";
  import AnnotationHeaderBarBackButton from "./annotation-header-bar-back-button.svelte";
  import AnnotationHeaderBarEntryName from "./annotation-header-bar-entry-name.svelte";
  import AnnotationHeaderBarStateBadge from "./annotation-header-bar-state-badge.svelte";
  import AnnotationHeaderBarTools from "./annotation-header-bar-tools.svelte";

  import type { WithElementRef } from "@/utils";

  import type { IdahDriverV2 } from "@/plugin/v2/driver";

  interface Props {
    driver: IdahDriverV2;
  }
  let { ref = $bindable(null), driver }: WithElementRef<HTMLAttributes<HTMLElement>> & Props = $props();

  let noteSidebarOpen = $state(untrack(() => driver.notesAdapter!.noteSidebarOpen));
  function onNoteToggle() {
    driver.notesAdapter!.toggleNoteSidebar();
  }
  $effect(() => {
    const notesAdapter = driver.notesAdapter!;
    return untrack(() =>
      notesAdapter.onNoteSidebarChange((open) => {
        noteSidebarOpen = open;
      }),
    );
  });
</script>

<nav bind:this={ref} id="annotation-header-bar" class="bg-sidebar grid grid-cols-3 border-b p-1">
  <div id="navigations" class="flex h-full min-w-0 items-center gap-2 overflow-hidden">
    <AnnotationHeaderBarBackButton {driver} />

    <Separator orientation="vertical" />
    <AnnotationHeaderBarEntryName name={driver.entryName} />

    <AnnotationHeaderBarStateBadge {driver} />
  </div>

  <AnnotationHeaderBarTools {driver} />

  <AnnotationHeaderBarActions {driver} {noteSidebarOpen} {onNoteToggle} />
</nav>

<script lang="ts">
  import { BriefcaseMedicalIcon, LockOpenIcon, Trash2Icon } from "@lucide/svelte";

  import Button from "$lib/components/ui/Button/Button.svelte";
  import * as Popover from "$lib/components/ui/Popover";

  import { showConfirmDeleteAnnotationsDialog } from "$lib/components/App/ConfirmDialog/confirm-delete";

  import { annotation } from "$lib/state/annotation.svelte";
  import { data, type AnnotationItem } from "$lib/state/data.svelte";
  import { getDriver } from "$lib/state/driver.svelte";
  import { isEditable } from "$lib/state/editor.svelte";
  import { viewport } from "$lib/state/viewport.svelte";
  import {
    annotationsWithRemovedTool,
    deletableRemovedToolIds,
    deleteAnnotationsByIds,
  } from "$lib/utils/removed-tool";

  // Variables
  let open = $state(false);

  const items = $derived(data.annotations?.items ?? []);
  const rows = $derived(annotationsWithRemovedTool(getDriver().config, items));
  const count = $derived(rows.length);
  // Deleting follows the same rules as the normal delete: editable, not in the
  // review workspace, never a locked annotation.
  const canDelete = $derived(isEditable() && !viewport.isReviewWorkspace);
  const hasLocked = $derived(rows.some((ann) => annotation.isLocked(ann)));

  // The list has nothing left to show once every row is gone.
  $effect(() => {
    if (open && rows.length === 0) open = false;
  });

  // Functions
  function shortId(id: string): string {
    return id.slice(0, 8);
  }

  function frameRange(ann: AnnotationItem): string | undefined {
    const shape = ann.shape_args as { start?: number; end?: number } | undefined;
    if (typeof shape?.start === "number" && typeof shape?.end === "number") {
      return `${shape.start}–${shape.end}`;
    }
    return undefined;
  }

  /** A locked tag cannot be unlocked anywhere else, so the row offers it here.
   *  Clear the annotation's own lock and its group's (a shape is locked by its
   *  group id), whichever holds it. */
  function unlock(ann: AnnotationItem): void {
    annotation.toggleLocked(ann.id, false);
    const groupId = ann.metadata?.group_id;
    if (typeof groupId === "string") annotation.toggleLocked(groupId, false);
  }

  function confirmDelete(ids: string[]): void {
    if (ids.length === 0) return;
    showConfirmDeleteAnnotationsDialog({
      count: ids.length,
      onConfirm: () => deleteAnnotationsByIds(getDriver(), ids),
    });
  }

  function confirmDeleteAll(): void {
    confirmDelete(deletableRemovedToolIds(getDriver().config, items, (ann) => annotation.isLocked(ann)));
  }
</script>

{#if count > 0}
  <Popover.Root bind:open>
    <div class="border-destructive/40 bg-destructive/5 mb-3 flex items-start gap-2 rounded-md border p-2">
      <BriefcaseMedicalIcon class="text-destructive mt-0.5 size-4 shrink-0" />
      <div class="flex min-w-0 flex-1 flex-col items-start gap-1.5">
        <span class="text-xs">
          {count === 1 ? "1 annotation uses a removed tool" : `${count} annotations use a removed tool`}
        </span>
        <Popover.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="outline" size="sm" class="h-7">
              <BriefcaseMedicalIcon class="size-3.5" />
              Review
            </Button>
          {/snippet}
        </Popover.Trigger>
      </div>
    </div>

    <!--
      z-[70] keeps this list above the sidebar (z-[60]) and below the shared
      confirm dialog (z-[80]). The confirm dialog's portal is created before this
      popover's, so at equal z-index it would render *behind* the list and its
      Confirm button would be unreachable.
    -->
    <Popover.Content align="start" side="left" class="z-[70] max-h-[70vh] w-96 overflow-y-auto p-3">
      <div class="mb-2 flex flex-col gap-0.5">
        <span class="text-sm font-semibold">Annotations using a removed tool</span>
        <span class="text-muted-foreground text-xs">
          These annotations use a tool that is no longer in the label configuration.
        </span>
      </div>

      <ul class="flex flex-col gap-1">
        {#each rows as ann (ann.id)}
          <li class="flex items-center gap-3 rounded-md border p-2 text-xs">
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="truncate font-medium">{ann.shape_type}</span>
              <span class="text-muted-foreground truncate">
                {ann.category || "No category"}
              </span>
              <span class="text-muted-foreground font-mono">{shortId(ann.id)}</span>
              {#if frameRange(ann)}
                <span class="text-muted-foreground">Frames {frameRange(ann)}</span>
              {/if}
            </div>

            {#if canDelete}
              {#if annotation.isLocked(ann)}
                <Button variant="outline" size="sm" class="h-7 shrink-0" onclick={() => unlock(ann)}>
                  <LockOpenIcon class="size-3.5" />
                  Unlock
                </Button>
              {:else}
                <Button variant="destructive" size="sm" class="h-7 shrink-0" onclick={() => confirmDelete([ann.id])}>
                  <Trash2Icon class="size-3.5" />
                  Delete
                </Button>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>

      {#if canDelete}
        <div class="mt-2 flex flex-col items-stretch gap-1">
          <Button variant="destructive" size="sm" disabled={hasLocked} onclick={confirmDeleteAll}>
            <Trash2Icon class="size-3.5" />
            Delete all
          </Button>
          {#if hasLocked}
            <span class="text-muted-foreground text-center text-xs">
              Unlock every annotation to delete them all.
            </span>
          {/if}
        </div>
      {/if}
    </Popover.Content>
  </Popover.Root>
{/if}

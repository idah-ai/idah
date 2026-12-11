<script lang="ts">
  import { ArrowDownAZIcon, ArrowDownZAIcon, ArrowUpDownIcon } from "@lucide/svelte";

  import { Button } from "@/components/ui/button";
  import { CommandGroup, CommandItem } from "@/components/ui/command";

  import type { SortDataSourceParams } from "@/components/app/datasource-table/types";

  type Direction = SortDataSourceParams["sortDirection"];
  let {
    ascending,
    descending,
    clearDisabled,
    onSelect,
    ascendingLabel = "Sort A-Z",
    descendingLabel = "Sort Z-A",
    command = false,
  }: {
    ascending: boolean;
    descending: boolean;
    clearDisabled: boolean;
    onSelect: (direction: Direction) => void | Promise<void>;
    ascendingLabel?: string;
    descendingLabel?: string;
    command?: boolean;
  } = $props();

  const options = $derived([
    { direction: "asc" as const, label: ascendingLabel, disabled: ascending, icon: ArrowDownAZIcon },
    { direction: "desc" as const, label: descendingLabel, disabled: descending, icon: ArrowDownZAIcon },
    { direction: "none" as const, label: "Clear sorting", disabled: clearDisabled, icon: ArrowUpDownIcon },
  ]);
</script>

{#snippet rows()}
  {#each options as { direction, label, disabled, icon: Icon } (direction)}
    {#if command}
      <CommandItem {disabled} onclick={() => onSelect(direction)}>
        <Icon class="size-4" />
        {label}
      </CommandItem>
    {:else}
      <Button
        type="button"
        variant="ghost"
        class="h-auto w-full justify-start px-2 py-1.5 font-normal"
        {disabled}
        onclick={() => onSelect(direction)}
      >
        <Icon class="text-muted-foreground size-4" />
        {label}
      </Button>
    {/if}
  {/each}
{/snippet}

{#if command}
  <CommandGroup heading="Sort">{@render rows()}</CommandGroup>
{:else}
  <section class="border-t p-1" aria-label="Sort">
    <h3 class="text-muted-foreground px-2 py-1.5 text-xs font-medium">Sort</h3>
    {@render rows()}
  </section>
{/if}

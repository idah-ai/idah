<script lang="ts">
  import type { Snippet } from "svelte";
  import { CommandGroup } from "@/components/ui/command";

  let { children, command = false }: { children: Snippet; command?: boolean } = $props();
</script>

{#if command}
  <CommandGroup heading="Filter">{@render children()}</CommandGroup>
{:else}
  <div class="p-1">
    <h3 class="text-muted-foreground px-2 py-1.5 text-xs font-medium">Filter</h3>
    {@render children()}
  </div>
{/if}

<script lang="ts">
  import { FunnelXIcon } from "@lucide/svelte";
  import { Button } from "@/components/ui/button";
  import { CommandItem } from "@/components/ui/command";

  let {
    disabled,
    onclick,
    command = false,
  }: {
    disabled: boolean;
    onclick: () => void | Promise<void>;
    command?: boolean;
  } = $props();
</script>

{#snippet label()}
  <FunnelXIcon class="text-muted-foreground size-4" />
  Clear filter
{/snippet}

{#if command}
  <CommandItem {disabled} {onclick}>{@render label()}</CommandItem>
{:else}
  <Button variant="ghost" class="w-full justify-start px-2 font-normal" {disabled} {onclick}>
    {@render label()}
  </Button>
{/if}

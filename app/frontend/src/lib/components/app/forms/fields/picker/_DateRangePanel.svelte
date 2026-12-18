<script lang="ts">
  import type { DateRange } from "bits-ui";
  import type { ComponentProps, Snippet } from "svelte";

  import { Button } from "@/components/ui/button";
  import RangeCalendar from "@/components/ui/range-calendar/range-calendar.svelte";

  // Props
  let {
    draft = $bindable(),
    presets,
    calendar,
    belowCalendar,
    footer,
    bodyClass = "flex flex-col md:flex-row",
    presetsClass = "flex max-w-lg flex-wrap gap-1 border-b p-2 md:w-36 md:flex-col md:border-r md:border-b-0",
    footerClass = "flex flex-wrap items-center justify-between gap-3 border-t p-3",
  }: {
    draft: DateRange | undefined;
    presets: readonly { label: string; disabled?: boolean; onSelect: () => void | Promise<void> }[];
    calendar?: Omit<ComponentProps<typeof RangeCalendar>, "value">;
    belowCalendar?: Snippet;
    footer: Snippet;
    bodyClass?: string;
    presetsClass?: string;
    footerClass?: string;
  } = $props();
</script>

<div class={bodyClass}>
  {#if presets.length}
    <div class={presetsClass}>
      {#each presets as preset (preset.label)}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="justify-start font-normal"
          disabled={preset.disabled}
          onclick={preset.onSelect}>{preset.label}</Button
        >
      {/each}
    </div>
  {/if}

  <div class:contents={!belowCalendar}>
    <RangeCalendar bind:value={draft} weekStartsOn={1} {...calendar} />
    {@render belowCalendar?.()}
  </div>
</div>
<div class={footerClass}>
  {@render footer()}
</div>

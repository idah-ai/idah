<script lang="ts">
  import { parseDate } from "@internationalized/date";
  import { ChevronDownIcon } from "@lucide/svelte";
  import type { DateRange } from "bits-ui";
  import {
    endOfDay,
    endOfMonth,
    endOfWeek,
    format,
    parseISO,
    startOfDay,
    startOfMonth,
    startOfWeek,
    subDays,
    subHours,
    subMonths,
    subWeeks,
  } from "date-fns";
  import { Button, buttonVariants } from "@/components/ui/button";
  import { Input } from "@/components/ui/input";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
  import DateRangePanel from "@/components/app/forms/fields/picker/_DateRangePanel.svelte";

  // Props
  let {
    start,
    end,
    onApply,
    onClear,
  }: {
    start?: Date;
    end?: Date;
    onApply: (start: Date, end: Date) => void | Promise<void>;
    onClear: () => void | Promise<void>;
  } = $props();

  // Variables
  const timePresets: { [label: string]: (now: Date) => [Date, Date] } = {
    "Last hour": (now) => [subHours(now, 1), now],
    "Last 24 hours": (now) => [subHours(now, 24), now],
    Today: (now) => [startOfDay(now), endOfDay(now)],
    Yesterday: (now) => [startOfDay(subDays(now, 1)), endOfDay(subDays(now, 1))],
    "This week": (now) => [startOfWeek(now, { weekStartsOn: 1 }), endOfWeek(now, { weekStartsOn: 1 })],
    "Last week": (now) => [
      startOfWeek(subWeeks(now, 1), { weekStartsOn: 1 }),
      endOfWeek(subWeeks(now, 1), { weekStartsOn: 1 }),
    ],
    "This month": (now) => [startOfMonth(now), endOfMonth(now)],
    "Last month": (now) => [startOfMonth(subMonths(now, 1)), endOfMonth(subMonths(now, 1))],
  };

  let timeOpen = $state(false);
  let draftRange = $state<DateRange>();
  let fromTime = $state("");
  let toTime = $state("");
  const draft = $derived(draftBounds());

  const presets = Object.entries(timePresets).map(([label, range]) => ({
    label,
    onSelect: async () => {
      openTimeFilter(false);
      await onApply(...range(new Date()));
    },
  }));

  // Functions
  async function clear(): Promise<void> {
    draftRange = undefined;
    fromTime = "";
    toTime = "";
    await onClear();
  }

  function openTimeFilter(open: boolean): void {
    timeOpen = open;
    if (!open) {
      draftRange = undefined;
      fromTime = "";
      toTime = "";
      return;
    }

    draftRange = {
      start: start && parseDate(format(start, "yyyy-MM-dd")),
      end: end && parseDate(format(end, "yyyy-MM-dd")),
    };
    fromTime = start && +start !== +startOfDay(start) ? format(start, "HH:mm") : "";
    toTime = end && format(end, "HH:mm:ss") !== "23:59:59" ? format(end, "HH:mm") : "";
  }

  function draftBounds(): [Date, Date] | undefined {
    if (!draftRange?.start || !draftRange.end) return;

    const start = parseISO(`${draftRange.start}T${fromTime || "00:00"}`);
    const end = toTime ? parseISO(`${draftRange.end}T${toTime}`) : endOfDay(parseISO(draftRange.end.toString()));
    if (start <= end) return [start, end];
  }
</script>

<Popover open={timeOpen} onOpenChange={openTimeFilter}>
  <PopoverTrigger
    class={buttonVariants({
      variant: "outline",
      size: "sm",
      class: start || end ? "border-primary bg-primary/5" : undefined,
    })}
  >
    <span class="text-muted-foreground">Time range:</span>
    {#if start || end}
      <span class="max-w-48 truncate">
        {start ? format(start, "d MMM yyyy HH:mm") : "Any start"} – {end ? format(end, "d MMM yyyy HH:mm") : "Any end"}
      </span>
    {:else}
      <span>All time</span>
    {/if}

    <ChevronDownIcon class="text-muted-foreground size-3" />
  </PopoverTrigger>

  <PopoverContent
    align="start"
    class="max-h-[var(--bits-popover-content-available-height)] w-max max-w-[calc(100vw-2rem)] overflow-y-auto"
  >
    <form
      onsubmit={async (event) => {
        event.preventDefault();
        const bounds = draft;
        if (!bounds) return;
        openTimeFilter(false);
        await onApply(...bounds);
      }}
    >
      <DateRangePanel
        bind:draft={draftRange}
        {presets}
        bodyClass="flex flex-wrap gap-3"
        presetsClass="flex flex-col items-start gap-1 [&>button]:font-medium"
        footerClass="mt-3 flex justify-between border-t pt-3"
      >
        {#snippet belowCalendar()}
          <div class="flex gap-2 border-t pt-2">
            <label class="grid gap-1 text-sm">
              From
              <Input type="time" step={300} bind:value={fromTime} />
            </label>
            <label class="grid gap-1 text-sm">
              To
              <Input type="time" step={300} bind:value={toTime} />
            </label>
          </div>
          <p class="text-muted-foreground mt-1 text-xs">Optional times in 5-minute steps, local time</p>
        {/snippet}

        {#snippet footer()}
          <Button type="button" variant="ghost" onclick={clear}>Clear filter</Button>
          <Button type="submit" disabled={!draft}>Apply</Button>
        {/snippet}
      </DateRangePanel>
    </form>
  </PopoverContent>
</Popover>

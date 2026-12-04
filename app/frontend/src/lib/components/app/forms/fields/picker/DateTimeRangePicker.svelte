<script lang="ts">
  import { parseDate } from "@internationalized/date";
  import { ChevronDownIcon } from "@lucide/svelte";
  import type { ComponentProps, Snippet } from "svelte";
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
  import Text from "@/components/ui/text/Text.svelte";
  import DateRangePanel from "@/components/app/forms/fields/picker/_DateRangePanel.svelte";

  // Props
  let {
    start,
    end,
    onApply,
    onClear,
    trigger,
    afterFilter,
  }: {
    start?: Date;
    end?: Date;
    onApply: (start: Date, end: Date) => void | Promise<void>;
    onClear: () => void | Promise<void>;
    trigger?: ComponentProps<typeof PopoverTrigger>["child"];
    afterFilter?: Snippet<[() => void]>;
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
    fromTime = "00:00:00";
    toTime = "23:59:59";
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
    fromTime = start ? format(start, "HH:mm:ss") : "00:00:00";
    toTime = end ? format(end, "HH:mm:ss") : "23:59:59";
  }

  function draftBounds(): [Date, Date] | undefined {
    if (!draftRange?.start || !draftRange.end) return;

    const from = fromTime || "00:00:00";
    const to = toTime || "23:59:59";
    // Native time inputs may omit seconds when they are zero.
    const fromInput = `${draftRange.start}T${from.length === 5 ? from + ":00" : from}`;
    const toInput = `${draftRange.end}T${to.length === 5 ? to + ":00" : to}`;
    const inputFormat = "yyyy-MM-dd'T'HH:mm:ss";
    const fromDate = start && format(start, inputFormat) === fromInput ? start : parseISO(fromInput);
    const toDate = end && format(end, inputFormat) === toInput ? end : new Date(+parseISO(toInput) + 999);
    if (fromDate <= toDate) return [fromDate, toDate];
  }
</script>

<Popover open={timeOpen} onOpenChange={openTimeFilter}>
  {#if trigger}
    <PopoverTrigger child={trigger} />
  {:else}
    <PopoverTrigger
      data-audit-filter-trigger
      class={buttonVariants({
        variant: start || end ? "default" : "outline",
        class: start || end ? "font-normal" : "text-muted-foreground font-normal",
      })}
    >
      <span>Time range</span>
      <ChevronDownIcon />
    </PopoverTrigger>
  {/if}

  <PopoverContent
    align="start"
    class="max-h-[var(--bits-popover-content-available-height)] w-auto max-w-[calc(100vw-2rem)] overflow-y-auto p-0"
  >
    <div class="border-b px-4 py-3">
      <Text size="sm" weight="medium">Time range</Text>
      <Text size="xs" class="text-muted-foreground">Local timezone</Text>
      {#if start || end}
        <Text size="xs" class="text-muted-foreground">
          {start ? format(start, "d MMM yyyy HH:mm:ss") : "Any start"} -
          {end ? format(end, "d MMM yyyy HH:mm:ss") : "Any end"}
        </Text>
      {/if}
    </div>

    <form
      onsubmit={async (event) => {
        event.preventDefault();
        const bounds = draft;
        if (!bounds) return;
        openTimeFilter(false);
        await onApply(...bounds);
      }}
    >
      <DateRangePanel bind:draft={draftRange} {presets} calendar={{ numberOfMonths: 2, locale: "en-GB" }}>
        {#snippet belowCalendar()}
          <div class="flex flex-wrap items-center gap-x-2 gap-y-2 border-t p-3">
            <label class="flex min-w-0 items-center gap-2 text-sm">
              <span class="shrink-0"
                >{draftRange?.start ? format(parseISO(draftRange.start.toString()), "d MMM yyyy") : "Start date"}</span
              >
              <Input type="time" step={1} bind:value={fromTime} aria-label="From time" class="w-auto" />
            </label>
            <span class="hidden sm:inline" aria-hidden="true">-</span>
            <label class="flex min-w-0 items-center gap-2 text-sm">
              <span class="shrink-0"
                >{draftRange?.end ? format(parseISO(draftRange.end.toString()), "d MMM yyyy") : "End date"}</span
              >
              <Input type="time" step={1} bind:value={toTime} aria-label="To time" class="w-auto" />
            </label>
          </div>
        {/snippet}

        {#snippet footer()}
          <Button type="button" variant="ghost" size="sm" onclick={clear}>Clear filter</Button>
          
          <div class="flex gap-2">
            <Button type="button" variant="outline" size="sm" onclick={() => openTimeFilter(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!draft}>Apply</Button>
          </div>
        {/snippet}
      </DateRangePanel>
    </form>
    {@render afterFilter?.(() => openTimeFilter(false))}
  </PopoverContent>
</Popover>

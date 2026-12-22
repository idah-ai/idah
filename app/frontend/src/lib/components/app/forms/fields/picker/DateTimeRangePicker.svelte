<script lang="ts">
  import { parseDate } from "@internationalized/date";
  import { ChevronDownIcon, type Icon as IconType } from "@lucide/svelte";
  import type { ComponentProps, Snippet } from "svelte";
  import type { DateRange } from "bits-ui";
  import {
    endOfDay,
    endOfMonth,
    endOfWeek,
    format,
    isValid,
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
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
  import Text from "@/components/ui/text/Text.svelte";
  import DateRangePanel from "@/components/app/forms/fields/picker/_DateRangePanel.svelte";
  import TimePicker from "@/components/app/forms/fields/picker/TimePicker.svelte";

  // Props
  let {
    open = $bindable(false),
    onCloseAutoFocus,
    onInteractOutside,
    start,
    end,
    onApply,
    onClear,
    trigger,
    afterFilter,
    triggerIcon: TriggerIcon = ChevronDownIcon,
  }: {
    open?: boolean;
    onCloseAutoFocus?: ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
    onInteractOutside?: ComponentProps<typeof PopoverContent>["onInteractOutside"];
    start?: Date;
    end?: Date;
    onApply: (start: Date, end: Date) => void | Promise<void>;
    onClear: () => void | Promise<void>;
    trigger?: ComponentProps<typeof PopoverTrigger>["child"];
    afterFilter?: Snippet<[() => void]>;
    triggerIcon?: typeof IconType;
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

  let draftRange = $state<DateRange>();
  let activeClock = $state<"from" | "to">();
  let fromTime = $state("");
  let toTime = $state("");
  const draft = $derived(draftBounds());

  const presets = Object.entries(timePresets).map(([label, range]) => ({
    label,
    onSelect: async () => {
      open = false;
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

  function initializeDraft(): void {
    draftRange = {
      start: start && parseDate(format(start, "yyyy-MM-dd")),
      end: end && parseDate(format(end, "yyyy-MM-dd")),
    };
    fromTime = start ? format(start, "HH:mm:ss") : "00:00:00";
    toTime = end ? format(end, "HH:mm:ss") : "23:59:59";
  }

  function discardDraft(event: Event): void {
    if (open) {
      event.preventDefault();
      return;
    }
    activeClock = undefined;
    draftRange = undefined;
    fromTime = "";
    toTime = "";
    onCloseAutoFocus?.(event);
  }

  function setClockOpen(clock: "from" | "to", open: boolean) {
    if (open) activeClock = clock;
    else if (activeClock === clock) activeClock = undefined;
  }

  function restoreClockFocus(event: Event) {
    if (!open || activeClock) event.preventDefault();
  }

  function selectDates(range: DateRange): void {
    if (
      draftRange?.start?.toString() !== range.start?.toString() ||
      draftRange?.end?.toString() !== range.end?.toString()
    ) {
      fromTime = "00:00:00";
      toTime = "23:59:59";
    }
    draftRange = range;
  }

  function draftBounds(): [Date, Date] | undefined {
    if (!draftRange?.start || !draftRange.end) return;

    const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
    if (!timePattern.test(fromTime) || !timePattern.test(toTime)) return;
    const fromInput = `${draftRange.start}T${fromTime}`;
    const toInput = `${draftRange.end}T${toTime}`;
    const inputFormat = "yyyy-MM-dd'T'HH:mm:ss";
    const fromDate = start && format(start, inputFormat) === fromInput ? start : parseISO(fromInput);
    const toDate = end && format(end, inputFormat) === toInput ? end : new Date(+parseISO(toInput) + 999);
    if (
      isValid(fromDate) &&
      isValid(toDate) &&
      format(fromDate, inputFormat) === fromInput &&
      format(toDate, inputFormat) === toInput &&
      fromDate <= toDate
    )
      return [fromDate, toDate];
  }
</script>

<Popover bind:open>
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
      <TriggerIcon />
    </PopoverTrigger>
  {/if}

  <PopoverContent
    onOpenAutoFocus={initializeDraft}
    onCloseAutoFocus={discardDraft}
    {onInteractOutside}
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
        open = false;
        await onApply(...bounds);
      }}
    >
      <DateRangePanel
        draft={draftRange}
        {presets}
        calendar={{ numberOfMonths: 2, locale: "en-GB", onValueChange: selectDates }}
      >
        {#snippet belowCalendar()}
          <div class="flex flex-wrap items-center gap-x-2 gap-y-2 border-t p-3">
            <div class="flex min-w-0 items-center gap-2 text-sm">
              <span class="shrink-0"
                >{draftRange?.start ? format(parseISO(draftRange.start.toString()), "d MMM yyyy") : "Start date"}</span
              >
              <TimePicker
                label="From time"
                bind:value={fromTime}
                bind:open={() => open && activeClock === "from", (open) => setClockOpen("from", open)}
                onCloseAutoFocus={restoreClockFocus}
              />
            </div>
            <span class="hidden sm:inline" aria-hidden="true">-</span>
            <div class="flex min-w-0 items-center gap-2 text-sm">
              <span class="shrink-0"
                >{draftRange?.end ? format(parseISO(draftRange.end.toString()), "d MMM yyyy") : "End date"}</span
              >
              <TimePicker
                label="To time"
                bind:value={toTime}
                bind:open={() => open && activeClock === "to", (open) => setClockOpen("to", open)}
                onCloseAutoFocus={restoreClockFocus}
              />
            </div>
          </div>
        {/snippet}

        {#snippet footer()}
          <Button type="button" variant="ghost" size="sm" onclick={clear}>Clear filter</Button>

          <div class="flex gap-2">
            <Button type="button" variant="outline" size="sm" onclick={() => (open = false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={!draft}>Apply</Button>
          </div>
        {/snippet}
      </DateRangePanel>
    </form>
    {@render afterFilter?.(() => (open = false))}
  </PopoverContent>
</Popover>

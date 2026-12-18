<script lang="ts">
  import type { ComponentProps } from "svelte";
  import { ArrowUpDownIcon, ChevronDownIcon, ChevronRightIcon } from "@lucide/svelte";

  import ClearFilterAction from "@/components/app/dropdown-menus/ClearFilterAction.svelte";
  import FilterSection from "@/components/app/dropdown-menus/FilterSection.svelte";
  import { Button, buttonVariants } from "@/components/ui/button";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import { Input } from "@/components/ui/input";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  import { logEventGroups } from "@/data/model/audit/logs/constants";

  // Props
  let {
    open = $bindable(false),
    onCloseAutoFocus,
    onInteractOutside,
    selected,
    depth,
    onChange,
  }: {
    open?: boolean;
    onCloseAutoFocus?: ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
    onInteractOutside?: ComponentProps<typeof PopoverContent>["onInteractOutside"];
    selected: string[];
    depth: number;
    onChange: (events: string[]) => void | Promise<void>;
  } = $props();

  // Variables
  let search = $state("");
  let expanded = $state(["accounts"]);
  const query = $derived(search.trim().toLowerCase());

  // Functions
  function setChoices(values: string[], checked: boolean): void | Promise<void> {
    return onChange(
      checked ? [...new Set([...selected, ...values])] : selected.filter((value) => !values.includes(value)),
    );
  }
</script>

<Popover bind:open>
  <PopoverTrigger
    data-audit-filter-trigger
    class={buttonVariants({
      variant: selected.length ? "default" : "outline",
      class: selected.length ? "font-normal" : "text-muted-foreground font-normal",
    })}
  >
    Event
    <ArrowUpDownIcon />
  </PopoverTrigger>

  <PopoverContent
    {onCloseAutoFocus}
    {onInteractOutside}
    align="start"
    class="flex max-h-[var(--bits-popover-content-available-height)] w-85 max-w-[calc(100vw-2rem)] flex-col p-0 [&>div]:flex [&>div]:min-h-0 [&>div]:flex-col"
  >
    <FilterSection>
      <div class="shrink-0 px-2 pb-2">
        <Input
          bind:value={search}
          placeholder="Search actions or types"
          aria-label="Search actions or resource types"
        />
      </div>

      <div class="me-2 max-h-72 min-h-0 overflow-y-auto">
        {#each logEventGroups.filter((group) => group.label
              .toLowerCase()
              .includes(query) || group.choices.some(({ label }) => label
                .toLowerCase()
                .includes(query))) as group (group.type)}
          {@const choices = group.label.toLowerCase().includes(query)
            ? group.choices
            : group.choices.filter(({ label }) => label.toLowerCase().includes(query))}
          {@const open = expanded.includes(group.type) || !!query}
          {@const actions = group.choices.map(({ value }) => value)}
          {@const count = actions.filter((value) => selected.includes(value)).length}
          {@const unavailable = group.scope < depth}
          <div class={unavailable ? "opacity-50" : ""}>
            <div class={["flex items-center gap-2 rounded-sm py-1.5 ps-1 pe-2", count > 0 && "bg-primary/10"]}>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
                aria-expanded={open}
                disabled={!!query}
                onclick={() =>
                  (expanded = open ? expanded.filter((type) => type !== group.type) : [...expanded, group.type])}
              >
                {#if open}<ChevronDownIcon class="size-4" />{:else}<ChevronRightIcon class="size-4" />{/if}
              </Button>

              <Checkbox
                class="border-muted-foreground data-[state=checked]:border-muted-foreground data-[state=checked]:text-muted-foreground rounded-sm shadow-none data-[state=checked]:bg-transparent"
                aria-label={group.label}
                checked={count === actions.length}
                indeterminate={count > 0 && count < actions.length}
                disabled={unavailable && count === 0}
                onCheckedChange={(checked) => setChoices(actions, checked && !unavailable)}
              />
              <span class="min-w-0 text-sm font-medium wrap-break-word">{group.label}</span>
              <span class="text-muted-foreground ml-auto shrink-0 text-xs"
                >{count ? `${count} of ` : ""}{actions.length}</span
              >
            </div>

            {#if open}
              {#each choices as choice (choice.value)}
                {@const checked = selected.includes(choice.value)}
                <div class={["flex items-center gap-2 rounded-sm px-2 py-1.5", checked && "bg-primary/10"]}>
                  <span class="w-8 shrink-0" aria-hidden="true"></span>
                  <Checkbox
                    class="border-muted-foreground data-[state=checked]:border-muted-foreground data-[state=checked]:text-muted-foreground rounded-sm shadow-none data-[state=checked]:bg-transparent"
                    id={`audit-event-${group.type}-${choice.value}`}
                    {checked}
                    disabled={unavailable && !checked}
                    onCheckedChange={(next) => setChoices([choice.value], next)}
                  />
                  <label for={`audit-event-${group.type}-${choice.value}`} class="min-w-0 text-sm wrap-break-word"
                    >{choice.label}</label
                  >
                </div>
              {/each}
            {/if}
          </div>
        {:else}
          <p class="text-muted-foreground px-2 py-3 text-sm">No matching events.</p>
        {/each}
      </div>

      <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center [&>button]:gap-3 [&>button:has(>svg)]:px-2">
        <ClearFilterAction disabled={!selected.length} onclick={() => onChange([])} />
      </div>
    </FilterSection>
  </PopoverContent>
</Popover>

<script lang="ts" generics="T extends Record">
  import { CheckIcon, ArrowUpDownIcon } from "@lucide/svelte";
  import type { ComponentProps, Snippet } from "svelte";

  import MultipleSelectDatasourceField from "@/components/app/forms/fields/select/multiple/multiple-select-datasource-field.svelte";
  import Badge from "@/components/ui/badge/badge.svelte";
  import ClearFilterAction from "@/components/app/dropdown-menus/ClearFilterAction.svelte";
  import FilterSection from "@/components/app/dropdown-menus/FilterSection.svelte";
  import { buttonVariants } from "@/components/ui/button";
  import { CommandItem } from "@/components/ui/command";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  import type { DataSource, ListOptions } from "@/data/DataSource";
  import type { LabelValue } from "@/utils/types";
  import type { Record } from "@/data/model/Record";

  // Props
  let {
    open = $bindable(false),
    onCloseAutoFocus,
    onInteractOutside,
    label,
    dataSource,
    displayKey,
    listOptions,
    values,
    onChange,
    onClear = () => onChange([]),
    busy = false,
    searchKey = "name__match",
    searchPlaceholder = `Search ${label.toLowerCase()}s`,
    searchValidator,
    emptySearchText = `Enter a ${label.toLowerCase()}`,
    invalidSearchText = `Enter a valid ${label.toLowerCase()}`,
    extraSelection,
    extra,
    option,
  }: {
    open?: boolean;
    onCloseAutoFocus?: ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
    onInteractOutside?: ComponentProps<typeof PopoverContent>["onInteractOutside"];
    label: string;
    dataSource: DataSource<T>;
    displayKey: keyof T;
    listOptions: ListOptions;
    values: string[];
    onChange: (values: string[]) => void | Promise<void>;
    onClear?: () => void | Promise<void>;
    busy?: boolean;
    searchKey?: string;
    searchPlaceholder?: string;
    searchValidator?: (value: string) => boolean;
    emptySearchText?: string;
    invalidSearchText?: string;
    extraSelection?: string;
    extra?: Snippet;
    option?: Snippet<[LabelValue<string | number>]>;
  } = $props();

  // Variables
  let optionsOpen = $state(false);
  let searchValue = $state("");
  const emptyChoicePlaceholder = $derived(
    searchValidator && !searchValue
      ? emptySearchText
      : searchValidator && !searchValidator(searchValue)
        ? invalidSearchText
        : "Nothing in scope matches.",
  );

  const selectedCount = $derived(values.length + Number(!!extraSelection));
  const name = $derived(`audit-filter-${label.toLowerCase().replaceAll(" ", "-")}`);
  const triggerClass = $derived(
    buttonVariants({
      variant: selectedCount ? "default" : "outline",
      class: selectedCount ? "font-normal" : "text-muted-foreground font-normal",
    }),
  );
</script>

{#snippet summary(choices: LabelValue<string | number>[] = [])}
  {@const first = choices.find((choice) => String(choice.value) === values[0])}
  {@const text = first?.label ?? values[0] ?? extraSelection ?? "All"}
  <span class="inline-flex max-w-36 min-w-0 items-center gap-1">
    <Badge class="min-w-0 shrink" variant="outline">
      <span class="min-w-0 truncate" title={String(text)}>{text}</span>
    </Badge>
    {#if selectedCount > 1}
      <Badge variant="outline">+ {selectedCount - 1} more...</Badge>
    {/if}
  </span>
{/snippet}

{#snippet footer()}
  {#if extra}{@render extra()}{/if}
  <div class="flex items-center justify-between gap-2">
    <ClearFilterAction disabled={busy || !selectedCount} onclick={onClear} />
  </div>
{/snippet}

{#snippet filterPopover(field: Snippet)}
  <Popover bind:open>
    <PopoverTrigger data-audit-filter-trigger class={triggerClass}>
      <span>{label}</span>
      <ArrowUpDownIcon />
    </PopoverTrigger>

    <PopoverContent
      onCloseAutoFocus={(event) => {
        if (open) {
          event.preventDefault();
          return;
        }
        optionsOpen = false;
        onCloseAutoFocus?.(event);
      }}
      {onInteractOutside}
      align="start"
      class="w-72 max-w-[calc(100vw-2rem)] p-0"
    >
      <FilterSection>
        <div class="px-2 pb-2">
          {@render field()}
        </div>

        {@render footer()}
      </FilterSection>
    </PopoverContent>
  </Popover>
{/snippet}

{#snippet exactSearch({ input }: { input: Snippet })}
  <FilterSection>
    <div class="px-2 pb-2">
      {@render input()}
    </div>
  </FilterSection>
{/snippet}

<MultipleSelectDatasourceField
  {name}
  class={searchValidator ? "w-auto" : "w-full"}
  {dataSource}
  {displayKey}
  {listOptions}
  {values}
  searchable
  searchKeyWithOperation={searchKey}
  {searchPlaceholder}
  {searchValidator}
  bind:searchValue
  bind:open={
    () => open && (searchValidator ? true : optionsOpen),
    (next) => {
      if (searchValidator) open = next;
      else optionsOpen = next;
    }
  }
  {onCloseAutoFocus}
  {onInteractOutside}
  slotField={searchValidator ? undefined : filterPopover}
  slotSearch={searchValidator ? exactSearch : undefined}
  {emptyChoicePlaceholder}
>
  {#snippet slotLabel()}{/snippet}

  {#snippet slotTrigger({ selectedChoices })}
    {#if searchValidator}
      <span data-audit-filter-trigger class={triggerClass}>
        <span class:sr-only={selectedCount > 0}>{label}</span>
        {#if selectedCount > 0}
          {@render summary(selectedChoices)}
        {/if}
        <ArrowUpDownIcon class="shrink-0" />
      </span>
    {:else}
      <span class={buttonVariants({ variant: "outline", class: "w-full justify-between font-normal" })}>
        <span class="sr-only">{label} options</span>
        {@render summary(selectedChoices)}
        <ArrowUpDownIcon class="text-muted-foreground shrink-0" />
      </span>
    {/if}
  {/snippet}

  {#snippet slotChoice({ choice })}
    {@const id = String(choice.value)}
    {@const selected = values.includes(id)}
    <CommandItem
      value={id}
      disabled={busy}
      onSelect={() => onChange(selected ? values.filter((value) => value !== id) : [...values, id])}
    >
      <CheckIcon class={selected ? "mr-2 size-4" : "mr-2 size-4 opacity-0"} />
      {#if option}
        {@render option(choice)}
      {:else}
        <span class="min-w-0 truncate" title={String(choice.label)}>{choice.label}</span>
      {/if}
      <span class="sr-only">{selected ? "Selected" : "Unselected"}</span>
    </CommandItem>
  {/snippet}

  {#snippet slotFooter()}
    <div class="audit-options-footer" class:border-t={!!searchValidator}>
      {#if searchValidator}
        {@render footer()}
      {/if}
    </div>
  {/snippet}
</MultipleSelectDatasourceField>

<style>
  :global([data-slot="popover-content"]):has(> .audit-options-footer) {
    width: min(22rem, calc(100vw - 2rem));
    min-width: 0;
  }
</style>

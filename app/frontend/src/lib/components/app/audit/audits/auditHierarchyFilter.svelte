<script lang="ts" generics="T extends Record">
  import { ChevronDownIcon } from "@lucide/svelte";
  import type { Snippet } from "svelte";

  import MultipleSelectDatasourceField from "@/components/app/forms/fields/select/multiple/multiple-select-datasource-field.svelte";
  import { Button, buttonVariants } from "@/components/ui/button";
  import { CommandItem } from "@/components/ui/command";

  import type { DataSource, ListOptions } from "@/data/DataSource";
  import type { Record } from "@/data/model/Record";

  let {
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
    extraSelection,
    extra,
    preview = false,
  }: {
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
    extraSelection?: string;
    extra?: Snippet;
    preview?: boolean;
  } = $props();

  const selectedCount = $derived(values.length + Number(!!extraSelection));
</script>

<MultipleSelectDatasourceField
  name={`audit-filter-${label.toLowerCase().replaceAll(" ", "-")}`}
  class="w-auto"
  {dataSource}
  {displayKey}
  {listOptions}
  {values}
  searchable
  searchKeyWithOperation={searchKey}
  {searchPlaceholder}
  {searchValidator}
  emptyChoicePlaceholder="Nothing in scope matches."
>
  {#snippet slotLabel()}{/snippet}
  {#snippet slotTrigger({ selectedChoices })}
    {@const first = selectedChoices?.find((choice) => choice.value === values[0])}
    <span
      class={buttonVariants({
        variant: "outline",
        size: "sm",
        class: selectedCount ? "border-primary bg-primary/5" : undefined,
      })}
    >
      <span class="text-muted-foreground">{label}:</span>
      <span class="max-w-36 truncate" title={String(first?.label ?? values[0] ?? extraSelection ?? "All")}>
        {first?.label ?? values[0] ?? extraSelection ?? "All"}{selectedCount > 1 ? ` +${selectedCount - 1}` : ""}
      </span>
      <ChevronDownIcon class="text-muted-foreground size-3" />
    </span>
  {/snippet}
  {#snippet slotChoice({ choice })}
    {@const id = String(choice.value)}
    {@const selected = values.includes(id)}
    <CommandItem
      value={id}
      disabled={busy}
      onSelect={() => onChange(selected ? values.filter((value) => value !== id) : [...values, id])}
    >
      <span aria-hidden="true" class="border-input flex size-4 shrink-0 items-center justify-center rounded-sm border">
        {#if selected}<span class="bg-primary size-2.5 rounded-xs"></span>{/if}
      </span>
      <span class="min-w-0 truncate" title={String(choice.label)}>{choice.label}</span>
      <span class="sr-only">{selected ? "Selected" : "Unselected"}</span>
    </CommandItem>
  {/snippet}
  {#snippet slotFooter({ hasMore, loading, loadMore })}
    <div class="border-t py-1" class:entry-filter-footer={label === "Entry"}>
      {#if hasMore}
        <Button variant="ghost" size="sm" disabled={loading} onclick={loadMore}>Load more</Button>
      {/if}
      {#if extra}
        {@render extra()}
      {/if}
      {#if preview}
        <p class="text-muted-foreground px-2 py-1 text-xs">Preview only. Selections do not filter audit results.</p>
      {/if}
      <div class="flex items-center justify-between gap-2 px-2">
        <Button variant="ghost" size="sm" disabled={busy || !selectedCount} onclick={onClear}>Clear filter</Button>
        {#if selectedCount}
          <span class="text-muted-foreground text-xs">{selectedCount} selected</span>
        {/if}
      </div>
    </div>
  {/snippet}
</MultipleSelectDatasourceField>

<style>
  :global([data-slot="popover-content"]):has(> .entry-filter-footer) {
    width: min(22rem, calc(100vw - 2rem));
    min-width: 0;
  }
</style>

<script lang="ts" generics="T extends Record">
  import type { ComponentProps } from "svelte";
  import { cn } from "@/utils";
  import { CheckIcon, ChevronsUpDownIcon, CircleXIcon, XIcon } from "@lucide/svelte";
  import { onDestroy, onMount, tick, type Snippet } from "svelte";

  import Button from "@/components/ui/button/button.svelte";
  import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandItem,
    CommandList,
    CommandSeparator,
  } from "@/components/ui/command";
  import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
  import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  import type { MultipleSelectDataSourceFieldBaseProps } from "@/components/app/forms/form-field.types";
  import type { ListOptions } from "@/data/DataSource";
  import type { Record } from "@/data/model/Record";
  import type { LabelValue } from "@/utils/types";
  import type { FormEventHandler, UIEventHandler } from "svelte/elements";
  import { SvelteMap } from "svelte/reactivity";

  // Props
  interface Props extends MultipleSelectDataSourceFieldBaseProps<T> {
    values: Array<string | number>;
    open?: boolean;
    onCloseAutoFocus?: ComponentProps<typeof PopoverContent>["onCloseAutoFocus"];
    onInteractOutside?: ComponentProps<typeof PopoverContent>["onInteractOutside"];
    maxSelections?: number;
    emptyChoicePlaceholder?: string;
    searchValidator?: (value: string) => boolean;
    slotFooter?: Snippet;
    slotField?: Snippet<[Snippet]>;
    slotSearch?: Snippet<[{ value: string; oninput: FormEventHandler<HTMLInputElement>; input: Snippet }]>;
  }
  let {
    displayKey,
    valueKey = "id" as keyof T,
    dataSource,
    listOptions,
    values = [],
    open = $bindable(false),
    onCloseAutoFocus,
    onInteractOutside,
    maxSelections = Infinity,
    name,
    label,
    placeholder = "Select an option",
    clearable = false,
    searchKeyWithOperation,
    disabled = false,
    required = false,
    searchable = false,
    searchPlaceholder = "Search an option",
    searchValue = $bindable(""),
    searchValidator,
    hiddenChoices = [],
    disabledChoices = [],
    emptyChoicePlaceholder = "No option found.",
    closeOnSelect = false,
    info,
    errors,
    class: className,
    onSelected,

    // Slots
    slotLabel,
    slotTrigger,
    slotTriggerValues,
    slotSelectAll,
    slotChoice,
    slotInfo,
    slotErrors,
    slotFooter,
    slotField,
    slotSearch,
  }: Props = $props();

  // Type
  type Choice = LabelValue<string | number, T>;

  // Variables
  let listElement = $state<HTMLDivElement | null>(null);
  let choices: Choice[] = $state([]);
  let page = $state(0);
  let itemsPerPage = $state(10);
  let hasMore = $state(true);
  let loadingChoices = $state(false);
  let searchFailed = $state(false);
  let choicesGeneration = 0;
  let searchInput = $state<HTMLInputElement | null>(null);
  let unfiltered:
    | { choices: Choice[]; page: number; hasMore: boolean; source: typeof dataSource; options: typeof listOptions }
    | undefined;
  let knownChoices: Choice[] = $state([]);
  const selectedIds = $derived(new Set(values.map(String)));
  const hiddenIds = $derived(new Set(hiddenChoices.map(String)));
  const disabledIds = $derived(new Set(disabledChoices.map(String)));
  const selectableChoices = $derived(
    choices.filter(({ value }) => !disabledIds.has(String(value)) && !hiddenIds.has(String(value))),
  );
  const selectedChoices = $derived(
    knownChoices.filter(({ value }) => selectedIds.has(String(value)) && !hiddenIds.has(String(value))),
  );
  const displayedChoices = $derived.by(() => {
    const matchingSelected =
      searchable && searchValue
        ? choices.filter(({ value }) => selectedIds.has(String(value)) && !hiddenIds.has(String(value)))
        : selectedChoices;
    const selected = new SvelteMap(matchingSelected.map((choice) => [String(choice.value), choice]));
    const ordered = [...selected.values()].sort((a, b) => String(a.label).localeCompare(String(b.label)));
    for (const choice of choices) {
      const id = String(choice.value);
      if (selected.has(id) || hiddenIds.has(id)) continue;
      selected.set(id, choice);
      ordered.push(choice);
    }
    return ordered.map((choice) => ({ ...choice, disabled: disabledIds.has(String(choice.value)) }));
  });
  let allChoicesSelected = $state(false);
  let showClearButton = $derived(clearable && selectedChoices.length > 0);

  // Lifecycle
  onMount(async () => {
    if (await fetchChoices()) void loadMoreIfListFits();

    const knownIds = new Set(knownChoices.map(({ value }) => String(value)));
    const missingIds = [...new Set(values.map(String))].filter((id) => !knownIds.has(id) && !hiddenIds.has(id));
    if (!missingIds.length) return;

    const results = await Promise.allSettled(missingIds.map((id) => dataSource.get(id)));
    const fetchedChoices = results.flatMap((result) => {
      if (result.status !== "fulfilled") return [];
      const { data } = result.value;
      const value = data[valueKey];
      if (hiddenIds.has(String(value)) || knownChoices.some((choice) => String(choice.value) === String(value)))
        return [];
      return [{ label: data[displayKey], value, data }];
    });
    knownChoices = [...knownChoices, ...fetchedChoices];
  });

  onDestroy(() => {
    choicesGeneration++;
  });

  // Functions
  function openPopover(): void {
    if (!disabled) return;
    open = true;
  }

  function closePopover(): void {
    open = !closeOnSelect;
  }

  async function fetchChoices(append = false): Promise<boolean> {
    const generation = ++choicesGeneration;
    if (!append) searchFailed = false;
    const source = dataSource;
    const options = listOptions;
    const query = searchable ? searchValue : "";
    if (query && searchValidator && !searchValidator(query)) {
      choices = [];
      page = 0;
      hasMore = false;
      loadingChoices = false;
      return true;
    }

    const nextPage = append ? page + 1 : 1;
    loadingChoices = true;
    try {
      if (!source) throw new Error("DataSource is required");

      const listOpts: ListOptions = { ...options, filters: { ...options?.filters } };

      /** Set default pagination */
      if (!listOpts.pagination) listOpts.pagination = { page: nextPage, itemsPerPage };

      /** Set default sort */
      if (!listOpts.sort) listOpts.sort = ["-id"];

      if (query) {
        if (!listOpts.filters) listOpts.filters = {};
        listOpts.filters[searchKeyWithOperation] = query;
      } else {
        listOpts.filters = { ...listOpts.filters };
      }

      const response = await source.list({ ...listOpts, count: true });
      if (generation !== choicesGeneration) return false;
      page = nextPage;
      hasMore = response.meta?.count ? response.meta?.count > page * itemsPerPage : false;

      // Return filtered choices excluding hiddenChoices
      const fetched = response.data
        .map((item) => ({
          label: item[displayKey],
          value: item[valueKey],
          disabled: disabledIds.has(String(item[valueKey])),
          data: item,
        }))
        .filter((choice) => !hiddenIds.has(String(choice.value)));
      knownChoices = [
        ...knownChoices.filter((known) => !fetched.some((choice) => String(choice.value) === String(known.value))),
        ...fetched,
      ];
      choices = append ? [...choices, ...fetched] : fetched;
      if (!query) unfiltered = { choices, page, hasMore, source, options };
      return true;
    } catch (error) {
      if (generation !== choicesGeneration) return false;
      if (append || !query) throw error;
      searchFailed = open;
      return false;
    } finally {
      if (generation === choicesGeneration) loadingChoices = false;
    }
  }

  function resetSearch(): void {
    choicesGeneration++;
    searchValue = "";
    allChoicesSelected = false;
    loadingChoices = false;
    searchFailed = false;
    const cached = unfiltered?.source === dataSource && unfiltered?.options === listOptions ? unfiltered : undefined;
    choices = cached?.choices ?? [];
    page = cached?.page ?? 0;
    hasMore = cached?.hasMore ?? true;
    unfiltered = cached;
  }

  async function updateSearch(query: string): Promise<void> {
    if (query === searchValue) return;
    if (query) {
      searchValue = query;
      allChoicesSelected = false;
      choices = [];
      page = 0;
      hasMore = false;
    } else {
      resetSearch();
    }

    if (!open || (page === 0 && !(await fetchChoices()))) return;
    void loadMoreIfListFits();
  }

  const filterChoices: FormEventHandler<HTMLInputElement> = (event) => updateSearch(event.currentTarget.value);

  async function select(choice: LabelValue<string | number>): Promise<void> {
    if (disabledIds.has(String(choice.value)) || hiddenIds.has(String(choice.value))) return;
    if (selectedIds.has(String(choice.value))) {
      values = values.filter((value) => value != choice.value);
    } else {
      if (values.length >= maxSelections) return;
      values = [...values, choice.value];
    }

    allChoicesSelected = false;
    closePopover();
    await onSelected?.(selectedChoices);
  }

  async function selectAll(selectedAllChoices: boolean): Promise<void> {
    allChoicesSelected = selectedAllChoices;

    if (selectedAllChoices) {
      values = selectableChoices.map(({ value }) => value).slice(0, maxSelections);
    } else {
      values = [];
    }

    closePopover();
    await onSelected?.(selectedChoices);
  }

  async function clearSelection(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    values = [];
    allChoicesSelected = false;
    closePopover();
    await onSelected?.(selectedChoices);
  }

  async function loadMore(): Promise<void> {
    if (!hasMore || loadingChoices) return;

    try {
      if (!(await fetchChoices(true))) return;
    } catch (error) {
      console.error("Unable to load more options", error);
      return;
    }

    if (allChoicesSelected) {
      const nextValues = selectableChoices.map(({ value }) => value).slice(0, maxSelections);
      if (nextValues.length !== values.length || nextValues.some((value, index) => value !== values[index])) {
        values = nextValues;
        await onSelected?.(selectedChoices);
      }
    }

    void loadMoreIfListFits();
  }

  async function loadMoreIfListFits(): Promise<void> {
    if (!hasMore) return;
    await tick();

    if (!open || !listElement) return;
    const { clientHeight, scrollHeight } = listElement;
    if (clientHeight > 0 && scrollHeight <= clientHeight) {
      await loadMore();
    }
  }

  const scrollToPaginate: UIEventHandler<HTMLDivElement> = ({ currentTarget }) => {
    const overflow = currentTarget.scrollHeight - currentTarget.clientHeight;
    if (overflow > 0 && currentTarget.scrollTop >= overflow * 0.6) {
      void loadMore();
    }
  };
</script>

{#snippet searchBox()}
  <InputGroup>
    <InputGroupInput
      bind:ref={searchInput}
      name="filter/multiple-select/{searchKeyWithOperation}"
      aria-label={searchPlaceholder}
      placeholder={searchPlaceholder}
      value={searchValue}
      oninput={filterChoices}
    />
    {#if searchValue}
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Clear search"
          onclick={() => {
            searchInput?.focus();
            void updateSearch("");
          }}
        >
          <XIcon />
        </InputGroupButton>
      </InputGroupAddon>
    {/if}
  </InputGroup>
{/snippet}

{#snippet field()}
  <Field id={name} class={cn("", className)}>
    {#if slotLabel}
      {@render slotLabel()}
    {:else}
      <FieldLabel for={name} {required}>{label}</FieldLabel>
    {/if}

    <Popover bind:open>
      <PopoverTrigger
        class={cn("w-full justify-between", {
          "border-destructive border-1": errors,
        })}
      >
        {#if slotTrigger}
          {@render slotTrigger({ selectedChoices, clearable, disabled })}
        {:else}
          <Button
            variant="outline"
            class="w-full justify-between"
            {disabled}
            role="combobox"
            aria-expanded={open}
            onclick={openPopover}
          >
            {#if selectedChoices.length > 0}
              {#if slotTriggerValues}
                {@render slotTriggerValues({ selectedChoices })}
              {:else}
                {selectedChoices.map((choice) => choice.label).join(", ")}
              {/if}
            {:else}
              <span class="text-muted-foreground">{placeholder}</span>
            {/if}

            <div class="ml-auto inline-flex items-center gap-2">
              <button
                type="button"
                class={cn("cursor-pointer", showClearButton ? "opacity-50" : "pointer-events-none opacity-0")}
                tabindex={showClearButton ? 0 : -1}
                aria-hidden={!showClearButton}
                onclick={clearSelection}
              >
                <CircleXIcon class="size-4 shrink-0" />
              </button>

              <ChevronsUpDownIcon class="size-4 shrink-0 opacity-50" />
            </div>
          </Button>
        {/if}
      </PopoverTrigger>

      <PopoverContent
        onOpenAutoFocus={async () => {
          if (page === 0 && !searchValue && !loadingChoices && !(await fetchChoices())) return;
          void loadMoreIfListFits();
        }}
        onCloseAutoFocus={(event) => {
          if (open) {
            event.preventDefault();
            return;
          }
          if (searchValue) resetSearch();
          onCloseAutoFocus?.(event);
        }}
        {onInteractOutside}
        align="start"
        class="w-auto min-w-[var(--bits-floating-anchor-width)] p-0"
      >
        <Command shouldFilter={false}>
          {#if searchable}
            {#if slotSearch}
              {@render slotSearch({ value: searchValue, oninput: filterChoices, input: searchBox })}
            {:else}
              <div class="p-2">
                {@render searchBox()}
              </div>
            {/if}
            <CommandSeparator />
          {/if}

          <CommandList bind:ref={listElement} onscroll={scrollToPaginate}>
            <CommandGroup>
              {#if !loadingChoices}
                <CommandEmpty>
                  {searchFailed ? "Unable to load options. Try searching again." : emptyChoicePlaceholder}
                </CommandEmpty>
              {/if}

              {#if slotSelectAll}
                {@render slotSelectAll({ selectAll, allChoicesSelected })}
              {/if}

              {#each displayedChoices as choice (String(choice.value))}
                {#if slotChoice}
                  {@render slotChoice({ choice, select })}
                {:else}
                  <CommandItem
                    disabled={choice.disabled ||
                      (values.length >= maxSelections && !selectedIds.has(String(choice.value)))}
                    onclick={() => select(choice)}
                  >
                    <CheckIcon
                      class={cn("mr-2 size-4", {
                        "opacity-0": !selectedIds.has(String(choice.value)),
                      })}
                    />

                    {choice.label}
                  </CommandItem>
                {/if}
              {/each}
            </CommandGroup>
          </CommandList>
        </Command>
        {@render slotFooter?.()}
      </PopoverContent>
    </Popover>

    {#if allChoicesSelected && values.length >= maxSelections}
      <FieldDescription role="status">Selection limit reached: {maxSelections} options.</FieldDescription>
    {/if}

    {#if slotInfo}
      {@render slotInfo()}
    {:else if info}
      <FieldDescription>{info}</FieldDescription>
    {/if}

    {#if slotErrors}
      {@render slotErrors()}
    {:else if errors}
      <FieldError>{errors}</FieldError>
    {/if}
  </Field>
{/snippet}

{#if slotField}
  {@render slotField(field)}
{:else}
  {@render field()}
{/if}

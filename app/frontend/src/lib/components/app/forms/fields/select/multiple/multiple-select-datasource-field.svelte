<script lang="ts" generics="T extends Record">
  import { cn } from "@/utils";
  import { CheckIcon, ChevronsUpDownIcon, CircleXIcon } from "@lucide/svelte";
  import { onDestroy, onMount, tick, type Snippet } from "svelte";

  import InputField from "@/components/app/forms/fields/input/input-field.svelte";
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
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  import type { MultipleSelectDataSourceFieldBaseProps } from "@/components/app/forms/form-field.types";
  import type { ListOptions } from "@/data/DataSource";
  import type { Record } from "@/data/model/Record";
  import type { LabelValue } from "@/utils/types";
  import type { FormEventHandler, UIEventHandler } from "svelte/elements";

  // Props
  interface Props extends MultipleSelectDataSourceFieldBaseProps<T> {
    values: Array<string | number>;
    maxSelections?: number;
    emptyChoicePlaceholder?: string;
    searchValidator?: (value: string) => boolean;
    slotFooter?: Snippet;
    slotField?: Snippet<[Snippet]>;
    slotSearch?: Snippet<[{ value: string; oninput: FormEventHandler<HTMLInputElement> }]>;
  }
  let {
    displayKey,
    valueKey = "id" as keyof T,
    dataSource,
    listOptions,
    values = [],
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
  let open: boolean = $state(false);
  let listElement = $state<HTMLDivElement | null>(null);
  let choices: Choice[] = $state([]);
  let page = $state(1);
  let itemsPerPage = $state(10);
  let hasMore = $state(true);
  let loadingChoices = false;
  let choicesGeneration = 0;
  let knownChoices: Choice[] = $state([]);
  let selectedChoices = $derived(knownChoices.filter((choice) => values.includes(choice.value)));
  let allChoicesSelected = $state(false);
  let showClearButton = $derived(clearable && selectedChoices.length > 0);

  // Lifecycle
  onMount(async () => {
    if (await fetchChoices()) void loadMoreIfListFits();

    const knownIds = new Set(knownChoices.map(({ value }) => String(value)));
    const missingIds = [...new Set(values.map(String))].filter((id) => !knownIds.has(id));
    if (!missingIds.length) return;

    const results = await Promise.allSettled(missingIds.map((id) => dataSource.get(id)));
    const fetchedChoices = results.flatMap((result) => {
      if (result.status !== "fulfilled") return [];
      const { data } = result.value;
      const value = data[valueKey];
      if (knownChoices.some((choice) => choice.value === value)) return [];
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
    if (searchable && searchValue && searchValidator && !searchValidator(searchValue)) {
      choices = [];
      page = 1;
      hasMore = false;
      loadingChoices = false;
      return true;
    }

    const nextPage = append ? page + 1 : 1;
    loadingChoices = true;
    try {
      if (!dataSource) throw new Error("DataSource is required");

      const listOpts: ListOptions = { ...listOptions, filters: { ...listOptions?.filters } };

      /** Set default pagination */
      if (!listOpts.pagination) listOpts.pagination = { page: nextPage, itemsPerPage };

      /** Set default sort */
      if (!listOpts.sort) listOpts.sort = ["-id"];

      if (searchable && searchValue) {
        if (!listOpts.filters) listOpts.filters = {};
        listOpts.filters[searchKeyWithOperation] = searchValue;
      } else {
        listOpts.filters = { ...listOpts.filters };
      }

      const response = await dataSource.list({ ...listOpts, count: true });
      if (generation !== choicesGeneration) return false;
      page = nextPage;
      hasMore = response.meta?.count ? response.meta?.count > page * itemsPerPage : false;

      // Return filtered choices excluding hiddenChoices
      const fetched = response.data
        .map((item) => ({
          label: item[displayKey],
          value: item[valueKey],
          disabled: disabledChoices.includes(item[valueKey]),
          data: item,
        }))
        .filter((choice) => !hiddenChoices.includes(choice.value));
      knownChoices = [
        ...knownChoices.filter((known) => !fetched.some((choice) => choice.value === known.value)),
        ...fetched,
      ];
      choices = append ? [...choices, ...fetched] : fetched;
      return true;
    } catch (error) {
      if (generation === choicesGeneration) throw error;
      return false;
    } finally {
      if (generation === choicesGeneration) loadingChoices = false;
    }
  }

  const filterChoices: FormEventHandler<HTMLInputElement> = async (event): Promise<void> => {
    searchValue = event.currentTarget.value;
    allChoicesSelected = false;
    if (await fetchChoices()) void loadMoreIfListFits();
  };

  async function select(choice: LabelValue<string | number>): Promise<void> {
    if (values.find((v) => v == choice.value)) {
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
      values = choices.map((choice) => choice.value).slice(0, maxSelections);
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
      const nextValues = choices.map((choice) => choice.value).slice(0, maxSelections);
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

{#snippet field()}
  <Field id={name} class={cn("", className)}>
    {#if slotLabel}
      {@render slotLabel()}
    {:else}
      <FieldLabel for={name} {required}>{label}</FieldLabel>
    {/if}

    <Popover
      bind:open
      onOpenChange={(isOpen) => {
        if (isOpen) void loadMoreIfListFits();
      }}
    >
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

      <PopoverContent align="start" class="w-auto min-w-[var(--bits-floating-anchor-width)] p-0">
        <Command>
          {#if searchable}
            {#if slotSearch}
              {@render slotSearch({ value: searchValue, oninput: filterChoices })}
            {:else}
              <InputField
                name="filter/multiple-select/{searchKeyWithOperation}"
                class="p-2"
                placeholder={searchPlaceholder}
                value={searchValue}
                oninput={filterChoices}
              />
            {/if}
            <CommandSeparator />
          {/if}

          <CommandList bind:ref={listElement} onscroll={scrollToPaginate}>
            <CommandGroup>
              <CommandEmpty>{emptyChoicePlaceholder}</CommandEmpty>

              {#if slotSelectAll}
                {@render slotSelectAll({ selectAll, allChoicesSelected })}
              {/if}

              {#each choices as choice, index (index)}
                {#if slotChoice}
                  {@render slotChoice({ choice, select })}
                {:else}
                  <CommandItem
                    disabled={values.length >= maxSelections && !values.includes(choice.value)}
                    onclick={() => select(choice)}
                  >
                    <CheckIcon
                      class={cn("mr-2 size-4", {
                        "opacity-0": !values.find((v) => v == choice.value),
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

<script lang="ts">
  import { ClockIcon } from "@lucide/svelte";
  import { RadioGroup } from "bits-ui";

  import { buttonVariants } from "@/components/ui/button";
  import { Field } from "@/components/ui/field";
  import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  // Props
  let {
    value = $bindable(""),
    open = $bindable(false),
    label,
    onCloseAutoFocus,
  }: {
    value?: string;
    open?: boolean;
    label: string;
    onCloseAutoFocus?: (event: Event) => void;
  } = $props();

  // Variables
  const columns = [
    { label: "Hours", options: timeOptions(24) },
    { label: "Minutes", options: timeOptions(60) },
    { label: "Seconds", options: timeOptions(60) },
  ];
  const parts = $derived(value.split(":"));
  let panel = $state<HTMLElement | null>(null);

  // Functions
  function timeOptions(count: number) {
    return Array.from({ length: count }, (_, index) => String(index).padStart(2, "0"));
  }

  function selectPart(index: number, option: string) {
    value = columns
      .map(({ options }, position) => {
        if (position === index) return option;
        return options.includes(parts[position]) ? parts[position] : "00";
      })
      .join(":");
  }

  function scrollToSelections() {
    for (const column of panel?.querySelectorAll<HTMLElement>('[role="radiogroup"]') ?? []) {
      const selected = column.querySelector<HTMLElement>('[aria-checked="true"]');
      if (selected) {
        column.scrollTop +=
          selected.getBoundingClientRect().top -
          column.getBoundingClientRect().top -
          (column.clientHeight - selected.offsetHeight) / 2;
      }
    }
  }
</script>

<Field class="w-28 shrink-0">
  <Popover bind:open>
    <InputGroup>
      <InputGroupInput
        type="text"
        bind:value
        aria-label={label}
        placeholder="HH:mm:ss"
        maxlength={8}
        autocomplete="off"
        spellcheck={false}
        class="pl-2 tabular-nums"
        onkeydown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
      <InputGroupAddon align="inline-end">
        <PopoverTrigger>
          {#snippet child({ props })}
            <InputGroupButton
              {...props}
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Choose ${label.toLowerCase()}`}
              data-time-picker-trigger
            >
              <ClockIcon />
            </InputGroupButton>
          {/snippet}
        </PopoverTrigger>
      </InputGroupAddon>
    </InputGroup>

    <PopoverContent
      bind:ref={panel}
      align="end"
      class="grid w-auto grid-cols-3 gap-1 p-2"
      onOpenAutoFocus={scrollToSelections}
      {onCloseAutoFocus}
      onInteractOutside={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-time-picker-trigger]"))
          event.preventDefault();
      }}
    >
      {#each columns as { label: unit, options }, index (unit)}
        <div class="min-w-0">
          <div class="text-muted-foreground px-1 pb-1 text-center text-xs">{unit}</div>
          <RadioGroup.Root
            value={parts[index] ?? ""}
            aria-label={unit}
            class="max-h-40 overflow-y-auto overscroll-contain p-1 [scrollbar-width:none]"
            onValueChange={(option) => selectPart(index, option)}
          >
            {#each options as option (option)}
              <RadioGroup.Item
                type="button"
                value={option}
                class={buttonVariants({
                  variant: option === parts[index] ? "default" : "ghost",
                  size: "sm",
                  class: "flex w-full tabular-nums",
                })}>{option}</RadioGroup.Item
              >
            {/each}
          </RadioGroup.Root>
        </div>
      {/each}
    </PopoverContent>
  </Popover>
</Field>

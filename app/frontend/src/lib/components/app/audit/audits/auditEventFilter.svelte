<script lang="ts">
  import { ChevronDownIcon, ChevronRightIcon } from "@lucide/svelte";

  import { Button, buttonVariants } from "@/components/ui/button";
  import Checkbox from "@/components/ui/checkbox/checkbox.svelte";
  import { Input } from "@/components/ui/input";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

  import { logActions, logResourceTypes } from "@/data/model/audit/logs/constants";

  let { selected = $bindable(), depth }: { selected: string[]; depth: number } = $props();

  const lifecycle = ["created", "updated", "deleted"];
  // Preview catalog. Scope levels reflect the proposed design, including annotation events.
  const groups = [
    { type: "accounts", scope: 0, actions: ["logged_in", "failed_log_in_attempt", ...lifecycle] },
    { type: "account_sessions", scope: 0, actions: ["logged_out"] },
    { type: "annotations", scope: 4, actions: lifecycle },
    { type: "datasets", scope: 2, actions: [...lifecycle, "exported"] },
    {
      type: "entries",
      scope: 3,
      actions: [...lifecycle, "assigned", "unassigned", "reopened", "start", "annotate", "submitted", "review"],
    },
    { type: "projects", scope: 1, actions: lifecycle },
    { type: "project_members", scope: 1, actions: lifecycle },
    { type: "medias", scope: 2, actions: lifecycle },
    { type: "exports", scope: 2, actions: ["exported"] },
    { type: "organizations", scope: 0, actions: lifecycle },
    { type: "storage_targets", scope: 0, actions: lifecycle },
  ].map(({ type, scope, actions }) => ({
    type,
    scope,
    label: logResourceTypes.find(({ value }) => value === type)?.label ?? "Annotations",
    choices: actions.map((action) => ({
      id: `${type}:${action}`,
      label: logActions.find(({ value }) => value === action)?.label ?? "Reopened",
    })),
  }));

  let search = $state("");
  let expanded = $state(["accounts"]);
  const query = $derived(search.trim().toLowerCase());
  const selectedGroups = $derived(groups.filter((group) => group.choices.some(({ id }) => selected.includes(id))));
  const firstGroup = $derived(selectedGroups[0]);
  const firstActions = $derived(firstGroup?.choices.filter(({ id }) => selected.includes(id)) ?? []);

  function setChoices(ids: string[], checked: boolean) {
    selected = checked ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id));
  }
</script>

<Popover>
  <PopoverTrigger
    class={buttonVariants({
      variant: "outline",
      size: "sm",
      class: selected.length ? "border-primary bg-primary/5" : undefined,
    })}
  >
    <span class="text-muted-foreground">Event:</span>
    <span class="max-w-48 truncate">
      {#if firstGroup}
        {firstGroup.label} › {firstActions.length === firstGroup.choices.length && firstActions.length > 1
          ? "all"
          : firstActions.map(({ label }) => label).join(", ")}{selectedGroups.length > 1
          ? ` +${selectedGroups.length - 1}`
          : ""}
      {:else}
        All
      {/if}
    </span>
    <ChevronDownIcon class="text-muted-foreground size-3" />
  </PopoverTrigger>
  <PopoverContent
    align="start"
    class="max-h-[var(--bits-popover-content-available-height)] w-85 max-w-[calc(100vw-2rem)] space-y-2 overflow-y-auto p-3"
  >
    <p class="text-muted-foreground text-xs">Resource type › action</p>
    <Input bind:value={search} placeholder="Search actions or types" aria-label="Search actions or resource types" />
    <div class="max-h-72 overflow-y-auto">
      {#each groups.filter((group) => group.label
            .toLowerCase()
            .includes(query) || group.choices.some(({ label }) => label
              .toLowerCase()
              .includes(query))) as group (group.type)}
        {@const choices = group.label.toLowerCase().includes(query)
          ? group.choices
          : group.choices.filter(({ label }) => label.toLowerCase().includes(query))}
        {@const open = expanded.includes(group.type) || !!query}
        {@const ids = group.choices.map(({ id }) => id)}
        {@const count = ids.filter((id) => selected.includes(id)).length}
        {@const unavailable = group.scope < depth}
        <div class={unavailable ? "opacity-50" : ""}>
          <div class="flex items-center gap-2 py-1">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`${open ? "Collapse" : "Expand"} ${group.label}`}
              aria-expanded={open}
              disabled={!!query}
              onclick={() =>
                (expanded = open ? expanded.filter((type) => type !== group.type) : [...expanded, group.type])}
            >
              {#if open}<ChevronDownIcon />{:else}<ChevronRightIcon />{/if}
            </Button>
            <Checkbox
              aria-label={group.label}
              checked={count === ids.length}
              indeterminate={count > 0 && count < ids.length}
              disabled={unavailable && count === 0}
              onCheckedChange={(checked) => setChoices(ids, checked && !unavailable)}
            />
            <span class="text-sm font-medium">{group.label}</span>
            <span class="text-muted-foreground ml-auto text-xs">{count ? `${count} of ` : ""}{ids.length}</span>
          </div>
          {#if open}
            {#each choices as choice (choice.id)}
              {@const checked = selected.includes(choice.id)}
              <div class="flex items-center gap-2 py-1 pl-9">
                <Checkbox
                  id={`audit-event-${choice.id}`}
                  {checked}
                  disabled={unavailable && !checked}
                  onCheckedChange={(next) => setChoices([choice.id], next)}
                />
                <label for={`audit-event-${choice.id}`} class="text-sm">{choice.label}</label>
              </div>
            {/each}
          {/if}
        </div>
      {:else}
        <p class="text-muted-foreground px-2 py-3 text-sm">No matching events.</p>
      {/each}
    </div>
    {#if depth}
      <p class="text-muted-foreground text-xs">
        Greyed events are outside the selected hierarchy in the design preview.
      </p>
    {/if}
    <p class="text-muted-foreground text-xs">Preview only. Event selections do not filter audit results.</p>
    <div class="flex items-center justify-between gap-2 border-t pt-2">
      <Button variant="ghost" size="sm" disabled={!selected.length} onclick={() => (selected = [])}>Clear filter</Button
      >
      {#if selected.length}<span class="text-muted-foreground text-xs">{selected.length} selected</span>{/if}
    </div>
  </PopoverContent>
</Popover>

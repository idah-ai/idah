<script lang="ts">
  import { untrack } from "svelte";
  import {
    ChevronDownIcon,
    CircleQuestionMarkIcon,
    FileTextIcon,
    KeyboardIcon,
    MoonIcon,
    RotateCcwIcon,
    Settings2Icon,
    SlidersHorizontalIcon,
    SquareCheckIcon,
    SquareXIcon,
    SunIcon,
    SunMoonIcon,
    TabletSmartphoneIcon,
  } from "@lucide/svelte";
  import { resetMode, setMode, userPrefersMode } from "mode-watcher";

  import DropdownMenus from "@/components/app/dropdown-menus/dropdown-menus.svelte";
  import KbdTooltipButton from "@/components/app/tooltips/KbdTooltipButton.svelte";
  import Tooltips from "@/components/app/tooltips/tooltips.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import { Checkbox } from "@/components/ui/checkbox";
  import Separator from "@/components/ui/separator/separator.svelte";
  import { Slider } from "@/components/ui/slider";
  import Switch from "@/components/ui/switch/switch.svelte";
  import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
  import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
  } from "@/components/ui/dropdown-menu";

  import WorkflowStepActions from "@/plugin/layout/header/workflow-step-actions.svelte";
  import type { WorkflowStepConfig } from "@/plugin/layout/header/workflow-step-types";
  import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

  import Text from "@/components/ui/text/Text.svelte";
  import EntryStatsModal from "@/plugin/v2/components/entry-stats-modal.svelte";
  import writableWithLocal from "@/utils/writableWithLocal";

  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
  import { NoteFeedRecord, noteFeedsBackendDataSource } from "@/data/model/dataset/notes/feeds/record";
  import { refetches } from "@/utils/refetch";
  import { showActionFailedToast } from "@/utils/error/error.toasts";

  import type { IDropdownMenus } from "@/components/app/dropdown-menus/types";
  import type { EntryWorkflowStep } from "@/data/model/dataset/entries/constants";
  import type { IdahDriverV2 } from "@/plugin/v2/driver";
  import type { ISettingItem } from "@/plugin/v2/types";
  import { SvelteMap } from "svelte/reactivity";

  // Props
  interface Props {
    // Concrete driver (not the sealed IIdahDriverV2) — same as this component's
    // parent — so core-only adapters like `settingsAdapter` are reachable.
    driver: IdahDriverV2;
    noteSidebarOpen?: boolean;
    onNoteToggle?: () => void;
  }
  let { driver, noteSidebarOpen = false, onNoteToggle }: Props = $props();

  // Workflow configuration from API response
  interface WorkflowConfig {
    name: string;
    label: string;
    description?: string;
    plugin: string;
    steps?: WorkflowStepConfig[];
  }

  // Variables
  let loading = $state(false);
  let openSettingsPopover = $state(false);
  let currentStepConfig: WorkflowStepConfig | undefined = $state(undefined);
  let openThemeMenu = $state(false);

  // Plugin-contributed settings (e.g. opacity sliders). Collected when the
  // Settings menu opens — by then the active plugin has registered via
  // driver.settings.register() during init(). Core just renders the controls;
  // each item's get/set is owned by the plugin.
  //
  // `collect`/`revision` are core-only, so they live on the concrete adapter
  // rather than the sealed driver.settings handed to plugins. Both deriveds are
  // lazy: nothing evaluates until the markup below reads them, which only
  // happens once the popover is open — so `collect()` still runs after the
  // plugin's init() has registered its providers, never before.
  let settingGroups = $derived(openSettingsPopover ? (driver.settingsAdapter?.collect() ?? []) : []);

  function settingKey(section: string, key: string): string {
    return `${section}:${key}`;
  }

  // ── Sub-section grouping for rendering ─────────────────────────────
  //
  // Items within a section are grouped by subSection so the template can
  // render sub-headers. Items without a subSection land in a single
  // unnamed group rendered last (no header).
  type SubSectionGroup = {
    subSection: string;
    items: ISettingItem[];
  };

  function groupBySubSection(items: ISettingItem[]): SubSectionGroup[] {
    const map = new SvelteMap<string, ISettingItem[]>();
    for (const item of items) {
      const key = item.subSection ?? "";
      const list = map.get(key);
      if (list) {
        list.push(item);
      } else {
        map.set(key, [item]);
      }
    }
    // Named sub-sections first (in registration order), then fallback.
    const named: SubSectionGroup[] = [];
    let fallback: SubSectionGroup | undefined;
    for (const [key, list] of map) {
      if (key === "") {
        fallback = { subSection: "", items: list };
      } else {
        named.push({ subSection: key, items: list });
      }
    }
    return fallback ? [...named, fallback] : named;
  }

  let renderedGroups = $derived(
    openSettingsPopover
      ? settingGroups.map((g) => ({
          section: g.section,
          subGroups: groupBySubSection(g.items),
        }))
      : [],
  );

  // Core-owned value mirror keyed by "section:key". The plugin's value is a
  // $state inside the plugin bundle, so reading it across the bundle boundary
  // (item.get()) registers no dependency here and the control would go stale.
  // Reading the adapter's `revision` does register one: any mutation — this UI,
  // a keyboard shortcut, or the command palette — calls invalidate(), which
  // bumps revision and re-runs this, re-reading every value. Same mechanism as
  // `driver.toolbar.revision` in annotation-header-bar-tools.svelte.
  let settingValues = $derived.by(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    driver.settingsAdapter?.revision; // track revision so values re-read on invalidate()
    const values: Record<string, number | string | boolean> = {};
    for (const group of settingGroups) {
      for (const item of group.items) {
        values[settingKey(group.section, item.key)] = item.get();
      }
    }
    return values;
  });

  // Mirrors each setting's disabled state, updated on every revision bump so the
  // template reactively greys out controls (e.g. grid size/opacity when grid is off).
  // Must be a separate $derived rather than inlining into the template because the
  // item descriptors from collect() are not themselves reactive — their `disabled`
  // closure captures plugin-side state that only this reactive pipeline re-reads.
  let disabledMap = $derived.by(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    driver.settingsAdapter?.revision; // same sync signal as settingValues
    const map: Record<string, boolean> = {};
    for (const group of settingGroups) {
      for (const item of group.items) {
        const d = item.disabled;
        map[settingKey(group.section, item.key)] = typeof d === "function" ? d() : !!d;
      }
    }
    return map;
  });

  // Single write path for EVERY control type. The caller passes its own already
  // narrowed `item.set(value)` call, so no casts are needed and the union stays
  // type-safe; the notify half is type-agnostic, so a new control type needs a
  // render branch only — no new sync code. `item.set()` is synchronous, so by
  // the time revision bumps, item.get() already returns the new value.
  function commitSetting(write: () => void): void {
    write();
    driver.settingsAdapter?.invalidate();
  }

  /** Reset every item in a section that has a declared default back to that default.
   *  Skips subSectionHeader items (e.g. the grid on/off switch) — those control
   *  section visibility and resetting them would hide the restored defaults. */
  function resetSection(items: ISettingItem[]): void {
    let changed = false;
    for (const item of items) {
      if (item.subSectionHeader) continue;
      if (item.default !== undefined && item.get() !== item.default) {
        item.set(item.default as never);
        if (item.type === "slider") {
          void item.persist?.(item.default).catch(showActionFailedToast);
        }
        changed = true;
      }
    }
    if (changed) {
      driver.settingsAdapter?.invalidate();
    }
  }

  // "idah-video" → "Idah Video". The menu appends " Settings".
  function humanizeSection(section: string): string {
    return section.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  }

  // Settings (Popover) and Theme (DropdownMenu) triggers each explicitly close
  // the OTHER one, composed on `onpointerdown` (not `onclick`). This matters:
  // bits-ui's Popover trigger toggles on `onclick`, but its DropdownMenu trigger
  // toggles on `onpointerdown` (its own `onclick` is a no-op for real mouse
  // clicks — it only handles a synthetic VoiceOver click via `e.detail === 0`).
  // Composing on `onclick` alone therefore never ran in time for the DropdownMenu
  // side: pointerdown already flipped its `open` state (and its {#if} branch swap
  // may have detached the very element the pending click was targeting) before
  // our onclick handler could fire. Binding on `onpointerdown` — the earliest
  // possible event, common to both triggers — runs before any of that, and we
  // explicitly forward to `props.onpointerdown` so each trigger's own open
  // behavior still fires correctly (Popover simply has no onpointerdown to
  // forward to, so that call is a harmless no-op there).
  function forwardPointerDown(props: Record<string, unknown>, e: PointerEvent): void {
    (props.onpointerdown as ((e: PointerEvent) => void) | undefined)?.(e);
  }

  // Persist auto-select preference in localStorage
  let autoSelectNextEntryStore = writableWithLocal("auto-select-next-entry", false);
  let autoSelectNextEntry = $state($autoSelectNextEntryStore);
  $effect(() => {
    autoSelectNextEntryStore.set(autoSelectNextEntry);
  });

  let showAutoSelect = $derived(
    driver.entryStatus && driver.entryStatus !== "completed" && driver.entryStatus !== "errored",
  );

  // Switch to review mode when entry is completed (only evaluated at mount since entryStatus is static)
  untrack(() => {
    if (driver.entryStatus === "completed") driver.setMode("review");
  });

  // Unresolved note feed count
  let unresolvedFeedCount = $state(0);

  $effect(() => {
    // React to refetches so count updates whenever feeds are fetched/resolved/created
    const _ = $refetches.noteFeeds.list;

    noteFeedsBackendDataSource
      .list({
        filters: {
          entry_id: driver.id,
          status__in: ["pending"],
        },
        fields: { [NoteFeedRecord.type]: ["id"] },
        pagination: { page: 1, itemsPerPage: 1 },
        count: true,
        noCache: true,
      })
      .then((res) => {
        unresolvedFeedCount = res.meta?.count ?? 0;
      })
      .catch(() => {
        unresolvedFeedCount = 0;
      });
  });

  // Track mode changes reactively
  let currentMode = $state(untrack(() => driver.mode));
  $effect(() => {
    const d = driver;
    return untrack(() =>
      d.onModeChange((event) => {
        currentMode = event.newValue;
      }),
    );
  });

  const reviewMenus: IDropdownMenus = {
    actions: {
      items: [
        {
          label: "Approve",
          icon: SquareCheckIcon,
          action: () => reviewAnnotation({ approved: true }),
        },
        {
          label: "Request changes",
          icon: SquareXIcon,
          action: () => reviewAnnotation({ approved: false }),
        },
      ],
    },
  };

  import { onMount } from "svelte";
  import { workflowsBasePath } from "@/data/model/dataset/workflows/record";

  // Lifecycle
  onMount(async () => {
    /** If frame step is not set in localStorage, set it to 10 as default */
    if (!localStorage.getItem("idah-video-frame-step")) {
      localStorage.setItem("idah-video-frame-step", "10");
    }

    // Fetch workflow configuration from backend
    try {
      const workflowsList = await fetch(workflowsBasePath);
      const jsonData = await workflowsList.json();

      const workflows: WorkflowConfig[] = jsonData.data.workflows;

      // Find the workflow configuration for the current dataset
      if (workflows && driver.workflowName) {
        const workflow = workflows.find((w: WorkflowConfig) => w.name === driver.workflowName);
        if (workflow) {
          // Find current step config by matching driver.workflowStep
          currentStepConfig = workflow.steps?.find((s: WorkflowStepConfig) => s.name === driver.workflowStep);
        }
      }
    } catch (error) {
      console.error("Failed to fetch workflow configuration:", error);
    }
  });

  // Functions
  async function submitAnnotation() {
    loading = true;
    await submit();
  }

  async function reviewAnnotation(props: { approved: boolean }) {
    const { approved } = props;
    loading = true;
    await submit({ approved });
  }

  async function submit(opts?: Record<string, boolean>) {
    entriesBackendDataSource.submit(driver.id, opts).then(async () => {
      $refetches.entries.list = new Date();

      // ── Auto-select next entry ──────────────────────────────────────────
      if (autoSelectNextEntry) {
        const nextEntryId = await entriesBackendDataSource.selectNextEntry(
          driver.dataset.id,
          driver.workflowStep as EntryWorkflowStep,
        );
        if (nextEntryId) {
          const pluginId = page.params.pluginId as string;
          window.location.href = resolve(`/entries/${nextEntryId}/plugin/${pluginId}`);
          return;
        }
      }

      // ── Fallback: existing behavior ─────────────────────────────────────
      try {
        const entriesRes = await entriesBackendDataSource.list({
          fields: {
            [EntryRecord.type]: ["id"],
          },
          filters: {
            dataset_id: driver.dataset.id,
          },
          noCache: true,
          pagination: {
            page: 1,
            itemsPerPage: 1,
          },
        });
        if (entriesRes.data.length) {
          goto(resolve(`/projects/${driver.project.id}/datasets/${driver.dataset.id}/entries`));
        } else {
          goto(resolve(`/projects/${driver.project.id}/datasets`));
        }
      } catch (error) {
        console.error(error);
        goto(resolve(`/projects/${driver.project.id}/datasets`));
      }
    });
  }

  // Determine the current workflow step type
  const isReviewStep = $derived(driver.workflowStep === "review");
  const isDoneStep = $derived(driver.workflowStep === "done");
  const isAnnotateStep = $derived(driver.workflowStep === "annotate");

  // For custom workflow steps (not standard review/annotate/done)
  const isCustomStep = $derived(!isReviewStep && !isDoneStep && !isAnnotateStep && driver.workflowStep !== "start");

  // Get a human-readable label for the current step
  function getStepLabel(step: string): string {
    return step
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");
  }

  function toggleCommand() {
    driver.command.openPalette();
  }
</script>

<div id="annotation-header-bar-actions" class="flex h-full items-center justify-end gap-2">
  <div id="annotation-header-bar-actions-menu" class="flex items-center gap-1">
    {#if currentMode === "review" || currentMode === "note"}
      <KbdTooltipButton
        label="All Notes"
        {driver}
        commandName="core:ui.toggle-note-sidebar"
        align="center"
        delayDuration={100}
        variant={noteSidebarOpen ? "default" : "ghost"}
        size="icon-sm"
        icon={FileTextIcon}
        onclick={onNoteToggle}
      />
    {/if}

    <KbdTooltipButton
      label="Shortcuts"
      {driver}
      commandName="core:ui.palette"
      icon={KeyboardIcon}
      align="center"
      delayDuration={100}
      variant="ghost"
      size="icon-sm"
      onclick={toggleCommand}
    />

    <!--
      Settings is a Popover (not a DropdownMenu) on purpose: a menu drives its
      submenus/highlights by pointer hover, which hijacks a slider mid-drag when
      the cursor sweeps over a sibling. A Popover has no hover-to-activate
      semantics, so the sliders below drag cleanly.
    -->
    <Popover bind:open={openSettingsPopover}>
      <PopoverTrigger>
        {#snippet child({ props })}
          {#if openSettingsPopover}
            <!-- No tooltip while open, or it peeks out from behind the popover -->
            <Button
              {...props}
              variant="default"
              size="icon-sm"
              onpointerdown={(e) => {
                openThemeMenu = false;
                forwardPointerDown(props, e);
              }}
            >
              <Settings2Icon />
            </Button>
          {:else}
            <KbdTooltipButton
              {...props}
              label="Settings"
              {driver}
              icon={Settings2Icon}
              align="center"
              delayDuration={100}
              variant="ghost"
              size="icon-sm"
              onpointerdown={(e) => {
                openThemeMenu = false;
                forwardPointerDown(props, e);
              }}
            />
          {/if}
        {/snippet}
      </PopoverTrigger>

      <PopoverContent
        align="start"
        side="bottom"
        class="min-w-96"
        onOpenAutoFocus={(e) => {
          // FocusScope's default behavior focuses the first tabbable element on
          // open — which is the first item's "?" description icon, not the
          // actual control (Slider/options). Suppressing it leaves focus where
          // it naturally is; Tab still works normally for a keyboard user who
          // explicitly navigates in, this only skips the automatic first jump.
          e.preventDefault();
        }}
      >
        <!-- Plugin-contributed settings, one section per plugin, with sub-sections -->
        {#each renderedGroups as group, groupIndex (group.section)}
          <div class={groupIndex === 0 ? "flex flex-col gap-3" : "mt-3 flex flex-col gap-3"}>
            <span class="text-muted-foreground flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
              <SlidersHorizontalIcon class="size-3.5" />
              {humanizeSection(group.section)} Settings
            </span>
            {#each group.subGroups as subGroup, i (subGroup.subSection || "")}
              {#if i > 0}
                <Separator />
              {/if}
              {#if subGroup.subSection}
                <span class="text-muted-foreground flex items-center gap-2 text-xs font-medium">
                  {subGroup.subSection}
                  {#each subGroup.items.filter((i) => i.subSectionHeader) as headerItem (headerItem.key)}
                    {#if headerItem.type === "switch"}
                      {@const hkey = settingKey(group.section, headerItem.key)}
                      <Switch
                        checked={settingValues[hkey] as boolean}
                        onCheckedChange={(v: boolean) => commitSetting(() => headerItem.set(v))}
                      />
                    {/if}
                  {/each}
                  {#if subGroup.items.some((i) => i.default !== undefined)}
                    <Button
                      variant="ghost"
                      size="xs"
                      class="ml-auto flex cursor-pointer items-center gap-1 hover:bg-blue-100"
                      onclick={() => resetSection(subGroup.items)}
                      title="Reset to defaults"
                    >
                      <RotateCcwIcon />
                      Reset all
                    </Button>
                  {/if}
                </span>
              {/if}
              {#each subGroup.items.filter((i) => !i.subSectionHeader) as item (item.key)}
                {@const key = settingKey(group.section, item.key)}
                <!--
                  Two-column row: label (+ tooltip) on the left, control on the right.
                  TO ADD A NEW CONTROL TYPE: after adding its interface + union member
                  in types.ts (core only), add a branch here that narrows on `item.type`,
                  reads its value from `settingValues[key]`, and writes back via
                  `commitSetting(() => item.set(v))`. No sync wiring is needed —
                  commitSetting and the settingValues mirror are type-agnostic.
                -->
                {#if item.type === "slider"}
                  <div class="grid grid-cols-[110px_1fr] items-center gap-3">
                    <span class="flex items-center gap-2 text-sm whitespace-nowrap">
                      {item.label}
                      {#if item.description}
                        <TooltipProvider ignoreNonKeyboardFocus>
                          <Tooltip delayDuration={100} ignoreNonKeyboardFocus>
                            <TooltipTrigger>
                              <CircleQuestionMarkIcon class="text-muted-foreground size-3.5" />
                            </TooltipTrigger>
                            <TooltipContent side="right" sideOffset={8} avoidCollisions={false} class="max-w-56">
                              {item.description}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      {/if}
                    </span>
                    <div class="flex items-center gap-2">
                      <Slider
                        type="single"
                        min={item.min}
                        max={item.max}
                        step={item.step}
                        value={settingValues[key] as number}
                        onValueChange={(v) => commitSetting(() => item.set(v))}
                        onValueCommit={() => void item.persist?.(item.get()).catch(showActionFailedToast)}
                        class={item.key.endsWith("-hue") ? "hue-slider flex-1" : "flex-1"}
                        disabled={disabledMap[key]}
                      />
                      <span class="text-muted-foreground w-8 shrink-0 text-right text-xs tabular-nums"
                        >{settingValues[key]}</span
                      >
                    </div>
                  </div>
                {:else if item.type === "options"}
                  <div class="grid grid-cols-[110px_1fr] items-center gap-3">
                    <span class="flex items-center gap-2 text-sm whitespace-nowrap">
                      {item.label}
                      {#if item.description}
                        <TooltipProvider ignoreNonKeyboardFocus>
                          <Tooltip delayDuration={100} ignoreNonKeyboardFocus>
                            <TooltipTrigger>
                              <CircleQuestionMarkIcon class="text-muted-foreground size-3.5" />
                            </TooltipTrigger>
                            <TooltipContent side="right" sideOffset={8} avoidCollisions={false} class="max-w-56">
                              {item.description}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      {/if}
                    </span>
                    <div
                      class="bg-muted grid gap-0.5 rounded-lg border p-0.5"
                      style="grid-template-columns: repeat({item.options.length}, minmax(0, 1fr));"
                    >
                      {#each item.options as opt (opt.value)}
                        <Button
                          variant={settingValues[key] === opt.value ? "default" : "ghost"}
                          size="sm"
                          onclick={() => commitSetting(() => item.set(opt.value))}
                          disabled={disabledMap[key]}
                        >
                          {opt.label}
                        </Button>
                      {/each}
                    </div>
                  </div>
                {:else if item.type === "switch"}
                  <div class="grid grid-cols-[110px_1fr] items-center gap-3">
                    <span class="flex items-center gap-2 text-sm whitespace-nowrap">
                      {item.label}
                      {#if item.description}
                        <TooltipProvider ignoreNonKeyboardFocus>
                          <Tooltip delayDuration={100} ignoreNonKeyboardFocus>
                            <TooltipTrigger>
                              <CircleQuestionMarkIcon class="text-muted-foreground size-3.5" />
                            </TooltipTrigger>
                            <TooltipContent side="right" sideOffset={8} avoidCollisions={false} class="max-w-56">
                              {item.description}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      {/if}
                    </span>
                    <Switch
                      checked={settingValues[key] as boolean}
                      onCheckedChange={(v: boolean) => commitSetting(() => item.set(v))}
                      disabled={disabledMap[key]}
                    />
                  </div>
                {/if}
              {/each}
            {/each}
          </div>
        {/each}
      </PopoverContent>
    </Popover>

    <!-- Theme — standalone dropdown, discrete choices so plain menu hover is safe here -->
    <DropdownMenu bind:open={openThemeMenu}>
      <DropdownMenuTrigger>
        {#snippet child({ props })}
          {#if openThemeMenu}
            <Button
              {...props}
              variant="default"
              size="icon-sm"
              onpointerdown={(e) => {
                openSettingsPopover = false;
                forwardPointerDown(props, e);
              }}
            >
              <SunMoonIcon />
            </Button>
          {:else}
            <KbdTooltipButton
              {...props}
              label="Theme"
              {driver}
              icon={SunMoonIcon}
              align="center"
              delayDuration={100}
              variant="ghost"
              size="icon-sm"
              onpointerdown={(e) => {
                openSettingsPopover = false;
                forwardPointerDown(props, e);
              }}
            />
          {/if}
        {/snippet}
      </DropdownMenuTrigger>

      <!-- onCloseAutoFocus prevented: FocusScope otherwise returns focus to the
           trigger when the menu closes, leaving the Theme button visibly focused. -->
      <DropdownMenuContent align="start" side="bottom" onCloseAutoFocus={(e) => e.preventDefault()}>
        <!-- closeOnSelect={false}: picking a theme keeps the menu open so the
             new selection is visible and others can be tried without reopening.
             Selected option gets the same "active" treatment as a selected
             tool/mode elsewhere (bg-primary, matching Button's default variant)
             instead of being disabled/greyed — it stays clickable, same as those.
             Compared against userPrefersMode (the raw stored preference: "light" |
             "dark" | "system"), NOT the resolved `mode` — otherwise picking "System"
             on a dark-OS machine would highlight "Dark" instead of "System". -->
        <DropdownMenuItem
          closeOnSelect={false}
          class={userPrefersMode.current === "light"
            ? "bg-primary text-primary-foreground data-highlighted:bg-primary/90 data-highlighted:text-primary-foreground"
            : ""}
          onclick={() => setMode("light")}
        >
          <SunIcon class="text-current" />
          Light
        </DropdownMenuItem>
        <DropdownMenuItem
          closeOnSelect={false}
          class={userPrefersMode.current === "dark"
            ? "bg-primary text-primary-foreground data-highlighted:bg-primary/90 data-highlighted:text-primary-foreground"
            : ""}
          onclick={() => setMode("dark")}
        >
          <MoonIcon class="text-current" />
          Dark
        </DropdownMenuItem>
        <DropdownMenuItem
          closeOnSelect={false}
          class={userPrefersMode.current === "system"
            ? "bg-primary text-primary-foreground data-highlighted:bg-primary/90 data-highlighted:text-primary-foreground"
            : ""}
          onclick={() => resetMode()}
        >
          <TabletSmartphoneIcon class="text-current" />
          System
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>

    <EntryStatsModal {driver} />
  </div>
  <!-- Editor / Review segmented toggle -->
  <div class="bg-muted flex items-center gap-0.5 rounded-lg border p-0.5">
    <Button
      variant={currentMode !== "review" && currentMode !== "note" ? "default" : "ghost"}
      size="sm"
      onclick={() => driver.setMode("editor")}
    >
      Editor
    </Button>
    <div class="relative">
      <Button
        variant={currentMode === "review" || currentMode === "note" ? "default" : "ghost"}
        size="sm"
        onclick={() => driver.setMode("review")}
      >
        Review
      </Button>
      {#if unresolvedFeedCount > 0}
        <span
          class="bg-destructive absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-bold text-white"
        >
          {unresolvedFeedCount > 99 ? "99+" : unresolvedFeedCount}
        </span>
      {/if}
    </div>
  </div>

  <!-- Auto-select next entry checkbox (hidden when entry is done or errored) -->
  {#if showAutoSelect}
    <Tooltips align="center" delayDuration={100}>
      {#snippet trigger()}
        <label class="flex cursor-pointer whitespace-nowrap" for="auto-select-next">
          <div class="flex items-center gap-1.5 p-1.5">
            <Checkbox bind:checked={autoSelectNextEntry} id="auto-select-next" />
            <Text size="xs" weight="light">Auto-select next entry</Text>
          </div>
        </label>
      {/snippet}
      {#snippet content()}
        Automatically opens the next available entry after you submit the current one.
      {/snippet}
    </Tooltips>
  {/if}

  {#if ["done", "error"].includes(driver.workflowStep)}
    <!-- TODO: What to show? -->
  {:else if driver.workflowStep === "review"}
    {#if currentStepConfig}
      <!-- Use dynamic workflow step component for review with config -->
      <WorkflowStepActions
        workflowStep={driver.workflowStep}
        {loading}
        stepConfig={currentStepConfig}
        onSubmit={async (opts) => {
          loading = true;
          await submit(opts);
        }}
      />
    {:else}
      <!-- Fallback to default review menus -->
      <DropdownMenus menus={reviewMenus}>
        {#snippet trigger({ props })}
          <Button {...props} size="sm" {loading} loadingLabel="Reviewing">
            Submit Review
            <ChevronDownIcon />
          </Button>
        {/snippet}
      </DropdownMenus>
    {/if}
  {:else if isCustomStep}
    <!-- Custom workflow step - use dynamic component if config available -->
    {#if currentStepConfig}
      <WorkflowStepActions
        workflowStep={driver.workflowStep}
        {loading}
        stepConfig={currentStepConfig}
        onSubmit={async (opts) => {
          loading = true;
          await submit(opts);
        }}
      />
    {:else}
      <!-- Fallback: simple submit button with step name -->
      <Button
        {loading}
        loadingLabel="Submitting {getStepLabel(driver.workflowStep)}"
        size="sm"
        onclick={submitAnnotation}
      >
        Submit {getStepLabel(driver.workflowStep)}
      </Button>
    {/if}
  {:else}
    <!-- Default annotation step or other standard steps -->
    <Button {loading} loadingLabel="Submitting" size="sm" onclick={submitAnnotation}>Submit</Button>
  {/if}
</div>

<style>
  :global(.hue-slider [data-slot="slider-track"]) {
    background: linear-gradient(
      to right,
      hsl(0, 80%, 50%),
      hsl(36, 80%, 50%),
      hsl(72, 80%, 50%),
      hsl(108, 80%, 50%),
      hsl(144, 80%, 50%),
      hsl(180, 80%, 50%),
      hsl(216, 80%, 50%),
      hsl(252, 80%, 50%),
      hsl(288, 80%, 50%),
      hsl(324, 80%, 50%),
      hsl(360, 80%, 50%)
    ) !important;
  }

  :global(.hue-slider [data-slot="slider-range"]) {
    display: none !important;
  }
</style>

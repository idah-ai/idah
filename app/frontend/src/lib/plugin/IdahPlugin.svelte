<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";

  import type { IdahDriverV2 } from "./v2/driver";
  import type { IPluginDriver } from "./v2/types";

  import AnnotationHeaderBar from "@/plugin/layout/header/annotation-header-bar.svelte";
  import IdahCommandPalette from "./v2/components/idah-command-palette.svelte";
  import NoteOverlay from "@/plugin/layout/notes/NoteOverlay.svelte";
  import NoteSidebar from "@/plugin/layout/sidebar/notes/NoteSidebar.svelte";

  import { authStatus } from "@/security/AuthContext";
  import { trackActivity } from "./v2/driver/activity-tracker";

  interface Props {
    driver: IdahDriverV2;
  }
  let { driver }: Props = $props();

  // Variables
  let pluginContainerElement = $state<HTMLElement | null>(null);
  let headerBarElement = $state<HTMLElement | null>(null);
  let headerBarHeight = $derived(headerBarElement?.clientHeight ?? 50);
  let plugin: IPluginDriver | undefined = $state();
  let notesReady = $state(false);

  let p: Promise<IPluginDriver> = new Promise<IPluginDriver>((ok, ko) => {
    if (!window.idah_plugin) {
      ko();
    } else {
      ok(window.idah_plugin as IPluginDriver);
    }
  });
  // ── Listen to mode changes to refresh toolbar ────────────────────────
  // Initial values; kept current by the driver subscriptions below.
  let currentMode = $state(untrack(() => driver.mode));
  let paletteOpen = $state(untrack(() => driver.command.isPaletteOpen()));
  let initialized = $state(false);

  let noteSidebarOpen = $state(untrack(() => driver.notesAdapter!.noteSidebarOpen));

  $effect(() => {
    const d = driver;
    return untrack(() => {
      const unsubscribers = [
        d.onModeChange((event) => {
          currentMode = event.newValue;

          switch (currentMode) {
            case "review": {
              noteSidebarOpen = true;
              break;
            }
            default: {
              break;
            }
          }
        }),
        d.notesAdapter!.onNoteSidebarChange((open) => {
          noteSidebarOpen = open;
        }),
      ];
      return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
    });
  });

  // Time tracking: every click, mouse-wheel and key press in the editor counts
  // as work (the server also counts saved changes). On the document, so dialogs
  // and the command palette, rendered outside the plugin container, count too.
  onMount(() => trackActivity(document, () => driver.notifyActivity()));

  onMount(() => {
    // Initialise notes cache from backend
    const na = driver.notesAdapter;
    if (na) {
      na.fetchForEntry()
        .then(() => {
          notesReady = true;
        })
        .catch(() => {
          notesReady = true;
        });
    } else {
      notesReady = true;
    }

    // Load the user's saved account settings BEFORE initialising the plugin.
    // Two reasons: (1) it loads shortcut overrides into the live map that
    // CommandManagerV2 already references, so remaps apply immediately; (2) the
    // plugin reads its persisted settings (e.g. category label visibility)
    // synchronously in init() via hydrateSettings, and reactivity does not cross
    // the plugin/core bundle boundary — so the value must already be present.
    // Guarded so a settings failure never blocks plugin startup.
    driver.accountSettings
      .load($authStatus.authContext?.id ?? "")
      .catch((err) => {
        console.error("Failed to load account settings; continuing with defaults", err);
      })
      .then(() => {
        p.then((_plugin) => {
          plugin = _plugin;
          plugin.init(driver.sealed());
          initialized = true; // quick fix for now to ensure plugin initialization before rendering toolbar(Items)
        });
      });
    const unsub = driver.command.onPaletteChange((open: boolean) => {
      paletteOpen = open;
    });
    return unsub;
  });

  $effect(() => {
    if (!plugin) return;
    if (!pluginContainerElement) return;
    if (initialized) plugin.render(pluginContainerElement);
  });

  onDestroy(() => {
    plugin?.close();
    driver.flushAccountSettings();
  });
</script>

<svelte:window onpagehide={() => driver.flushAccountSettings()} />

<div class="relative">
  {#if initialized}
    {#if notesReady && (currentMode === "review" || currentMode === "note")}
      <NoteOverlay {driver} notesAdapter={driver.notesAdapter} />
    {/if}

    <AnnotationHeaderBar bind:ref={headerBarElement} {driver} />

    <IdahCommandPalette
      open={paletteOpen}
      onOpenChange={(o) => driver.command.openPalette(o)}
      commandManager={driver.command}
      mode={currentMode}
      accountSettings={driver.accountSettings}
    />
  {/if}
  <!-- Plugin Container -->
  <div style:height={`calc(100vh - ${headerBarHeight + 1}px)`} bind:this={pluginContainerElement}>
    {#await p}
      Loading Plugins
    {:then}
      should be overriden by plugin render
    {:catch}
      Could not find plugin
    {/await}
  </div>

  <!-- Note Sidebar (overlay) -->
  <NoteSidebar
    {driver}
    open={initialized && (currentMode === "review" || currentMode === "note") && noteSidebarOpen}
    onSidebarClose={() => {
      noteSidebarOpen = false;
      driver.notesAdapter!.closeNoteSidebar();
    }}
  />
</div>

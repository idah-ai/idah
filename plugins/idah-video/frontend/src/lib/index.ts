// place files you want to import through the `$lib` alias in this folder.
import { mount, unmount } from "svelte";

import { type IIdahDriverV2 } from "$idah/v2/types";
import Plugin from "$lib/components/Plugin.svelte";
import { initDriver } from "./state/driver.svelte";
import { initDataStores, destroyDataStores } from "./state/data.svelte";
import { clipboard } from "./state/clipboard.svelte";
import { placement } from "./state/placement.svelte";
import { registerAllCommands } from "./commands";
import { initToolbar } from "./toolbar";
import { registerStats } from "./stats";
import { registerSettings, hydrateSettings } from "./settings";
import { snapEngine } from "./snap-engine/instance";
import { registerVideoAdapters } from "./snap-engine/adapters/video";

interface IPluginDriver {
  name: string;
  label: string;
  description: string;
  version: string;
  type: string;
  init(driver: IIdahDriverV2): void;
  render(parent: HTMLElement): void;
  close(): void;
}

let mounted: object;

const idahVideoPlugin: IPluginDriver = {
  name: "idah-video",
  label: "IDAH Video Annotation",
  description: "A module for annotating video.",
  version: "1.0.0",
  type: "video",
  init(driver: IIdahDriverV2) {
    console.debug("Initializing plugin", { this: this });
    initDriver(driver);
    // A new entry: a copy of the previous entry must never be placed here.
    placement.reset();
    clipboard.clear();
    initDataStores();
    registerAllCommands(driver);
    initToolbar(driver);
    registerStats(driver);
    registerSettings(driver);
    hydrateSettings(driver);

    // Register shape adapters for magnetic snap
    registerVideoAdapters(snapEngine);

    console.debug("Plugin initialized", { this: this, driver });
  },

  render(parent: HTMLElement) {
    console.debug("Rendering Plugin", { this: this, parent });

    if (!parent) return console.error("Missing:", { parent });

    parent.innerHTML = "";
    // NOTE: The V2 driver is expected to be set up externally via
    //   initDriver(driver); initDataStores();
    // before render() is called. The IdahVideoPlugin no longer wires them.
    mounted = mount(Plugin, { target: parent });
  },

  close() {
    console.debug("Closing Plugin", { this: this, parent, mounted });
    // Entry teardown: the armed ghost and the clipboard do not survive the
    // entry switch (cross-entry paste is not supported).
    placement.reset();
    clipboard.clear();
    destroyDataStores();
    if (mounted) {
      unmount(mounted);
    }
  },
};

export default idahVideoPlugin;

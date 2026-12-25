// ---------------------------------------------------------------------------
// index.svelte.test.ts — IdahDriverV2 construction wiring
// ---------------------------------------------------------------------------

import { describe, expect, it, vi } from "vitest";

// The driver pulls in the toast component and the IndexedDB annotations driver,
// neither of which is needed to exercise the constructor wiring.
vi.mock("@/components/ui/toast/index.svelte", () => ({
  showToast: vi.fn(),
  dismissToast: vi.fn(),
}));

vi.mock("./adapter/idb-driver", () => ({
  IdbBackedAnnotationsDriverAdapter: vi.fn(() => null),
}));

import { IdahDriverV2 } from "./index";
import type { IConfig } from "../types";

const ENTRY_ID = "entry-1";

function makeDriver(config: IConfig = {}) {
  return new IdahDriverV2({
    id: ENTRY_ID,
    entryName: "Entry 1",
    dataset: { id: "ds-1", name: "Dataset", modality: "idah-video", label_config_version_id: null },
    project: { id: "project-1", name: "Project" },
    media: {
      id: "media-1",
      resource: "video",
      key: "key-1",
      mime_type: "video/mp4",
      filename: "clip.mp4",
      meta: {},
      url: "https://example.test/clip.mp4",
    },
    config,
    feedbackConfig: {},
    workflowStep: "annotate",
    entryStatus: "in_progress",
    timeTracking: null,
    workTimes: [],
  });
}

describe("IdahDriverV2", () => {
  it("passes the entry id to AccountSettingsManager", async () => {
    const driver = makeDriver();

    // upsertForEntry throws "Entry settings require an active entry" unless the
    // manager was constructed with the driver's entry id.
    await expect(driver.accountSettings.upsertForEntry("media:opacity", 0.5, 1)).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// data-label-config.test.ts — the plugin reads the check result back after a
// save settles.
//
// A create/update response carries the annotation's new label-config check
// result, which the host writes into its cache. When the write queue drains
// (onSyncChange queued === 0), the plugin reads the four `label_config_*` fields
// back for the ids it wrote and upserts only those fields into its store, so the
// error icon and the entry statistics update without a reopen. The user's own
// fields must never be overwritten by the read-back.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";

const fake = vi.hoisted(() => {
  const syncListeners: Array<(event: { queued: number }) => void> = [];
  const fetch = vi.fn(async (_filter?: Record<string, unknown>) => [] as Record<string, unknown>[]);
  const annotations = {
    fetch,
    create: vi.fn(async (data: Record<string, unknown>) => ({ id: "created", ...data })),
    update: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    setShape: vi.fn(async () => {}),
    setShapes: vi.fn(async () => {}),
  };
  return {
    syncListeners,
    annotations,
    notes: { onNotesChange: vi.fn(() => () => {}) },
    onSyncChange: vi.fn((cb: (event: { queued: number }) => void) => {
      syncListeners.push(cb);
      return () => {};
    }),
  };
});

vi.mock("$lib/state/driver.svelte", () => ({ getDriver: () => fake }));

import { initDataStores, destroyDataStores, data } from "./data.svelte";

function settle(): void {
  for (const cb of fake.syncListeners) cb({ queued: 0 });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("label-config check read-back", () => {
  beforeEach(() => {
    destroyDataStores();
    fake.syncListeners.length = 0;
    fake.annotations.fetch.mockReset();
    fake.annotations.fetch.mockResolvedValue([]);
    fake.annotations.create.mockClear();
    fake.annotations.update.mockClear();
  });

  it("upserts the four check fields after a create settles", async () => {
    initDataStores();
    await data.annotations!.create({
      id: "ann-1",
      shape_type: "idah-video:bounding-box",
      shape_args: {},
      category: "vehicle",
      properties: { color: "red" },
    });

    fake.annotations.fetch.mockResolvedValue([
      {
        id: "ann-1",
        shape_type: "idah-video:bounding-box",
        shape_args: {},
        category: "vehicle",
        properties: { color: "red" },
        label_config_version_id: "v2",
        label_config_checked_version_id: "v2",
        label_config_issues: [{ code: "unknown_option", severity: "error", path: "properties.color" }],
        label_config_has_errors: true,
      },
    ]);

    settle();
    await flush();

    const item = data.annotations!.items.find((a) => a.id === "ann-1")!;
    expect(item.label_config_version_id).toBe("v2");
    expect(item.label_config_checked_version_id).toBe("v2");
    expect(item.label_config_has_errors).toBe(true);
    expect(item.label_config_issues).toEqual([
      { code: "unknown_option", severity: "error", path: "properties.color" },
    ]);
  });

  it("never overwrites the user's fields with the read-back", async () => {
    initDataStores();
    await data.annotations!.create({
      id: "ann-1",
      shape_type: "idah-video:bounding-box",
      shape_args: {},
      category: "vehicle",
      properties: { color: "red" },
    });

    // The read-back record carries stale user fields; only the check fields are
    // taken.
    fake.annotations.fetch.mockResolvedValue([
      {
        id: "ann-1",
        shape_type: "idah-video:bounding-box",
        shape_args: { stale: true },
        category: "stale-category",
        properties: { color: "blue" },
        label_config_has_errors: true,
      },
    ]);

    settle();
    await flush();

    const item = data.annotations!.items.find((a) => a.id === "ann-1")!;
    expect(item.category).toBe("vehicle");
    expect(item.properties).toEqual({ color: "red" });
    expect(item.shape_args).toEqual({});
    expect(item.label_config_has_errors).toBe(true);
  });

  it("does not read back when nothing was written", async () => {
    initDataStores();
    // initDataStores preloads the range and the tombstones, so fetch is called
    // once there; only a settle with no recorded ids must not fetch again.
    fake.annotations.fetch.mockClear();
    settle();
    await flush();
    expect(fake.annotations.fetch).not.toHaveBeenCalled();
  });
});

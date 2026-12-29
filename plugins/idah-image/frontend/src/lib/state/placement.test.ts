// ---------------------------------------------------------------------------
// placement.test.ts — Unit tests for the copy/paste ghost placement state
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";
import { IMAGE_BOUNDING_BOX, IMAGE_ELLIPSE } from "$lib/types";

// ── Hoisted mutable state for mocks ────────────────────────────────────────
const mockClipboard = vi.hoisted(() => ({
  hasData: false,
  annotations: null as any,
  centroid: [0, 0] as [number, number],
}));
const mockCursor = vi.hoisted(() => ({ value: [0.5, 0.5] as [number, number] }));
const mockModeListeners = vi.hoisted(() => new Set<(e: unknown) => void>());
const mockStackListeners = vi.hoisted(() => new Set<() => void>());
const mockStacks = vi.hoisted(() => ({ undo: [] as unknown[], redo: [] as unknown[] }));
const mockDriver = vi.hoisted(() => ({
  onModeChange(cb: (e: unknown) => void) {
    mockModeListeners.add(cb);
    return () => mockModeListeners.delete(cb);
  },
  command: {
    history: () => mockStacks,
    onStackChange(cb: () => void) {
      mockStackListeners.add(cb);
      return () => mockStackListeners.delete(cb);
    },
  },
}));

vi.mock("$lib/state/clipboard.svelte", () => ({ clipboard: mockClipboard }));
vi.mock("$lib/state/viewport.svelte", () => ({
  viewport: {
    get cursor() {
      return mockCursor.value;
    },
  },
}));
vi.mock("$lib/state/driver.svelte", () => ({ getDriver: () => mockDriver }));

import { placement, computePlacementDelta, buildGhostRecords } from "./placement.svelte";

// ── Helpers ────────────────────────────────────────────────────────────────

function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    shape_type: IMAGE_BOUNDING_BOX,
    shape_args: {
      points: [
        [0.25, 0.25],
        [0.75, 0.75],
      ],
    },
    category: "person",
    properties: { key: "value" },
    metadata: undefined,
    centroidOffset: [0, 0],
    ...overrides,
  };
}

/** Put data in the clipboard and arm the ghost. */
function armWith(entries: any[] = [makeEntry()], centroid: [number, number] = [0.5, 0.5]): void {
  mockClipboard.hasData = true;
  mockClipboard.annotations = entries;
  mockClipboard.centroid = centroid;
  placement.arm();
}

const MODE_EVENT = { oldValue: "editor", newValue: "review" };

beforeEach(() => {
  placement.reset();
  mockClipboard.hasData = false;
  mockClipboard.annotations = null;
  mockClipboard.centroid = [0, 0];
  mockCursor.value = [0.5, 0.5];
  mockModeListeners.clear();
  mockStackListeners.clear();
  mockStacks.undo.length = 0;
  mockStacks.redo.length = 0;
});

// ── Pure helpers ───────────────────────────────────────────────────────────

describe("computePlacementDelta", () => {
  it("translates the centroid onto the pointer", () => {
    expect(computePlacementDelta([0.75, 0.25], [0.5, 0.5])).toEqual([0.25, -0.25]);
  });

  it("is zero when the pointer is on the centroid", () => {
    expect(computePlacementDelta([0.5, 0.5], [0.5, 0.5])).toEqual([0, 0]);
  });
});

describe("buildGhostRecords", () => {
  it("builds one ghost record per clipboard entry with translated points", () => {
    const ghosts = buildGhostRecords([makeEntry()], [0.125, -0.125]);
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].id).toBe("placement-ghost-0");
    expect(ghosts[0].shape_type).toBe(IMAGE_BOUNDING_BOX);
    expect(ghosts[0].category).toBe("person");
    expect(ghosts[0].properties).toEqual({ key: "value" });
    expect(ghosts[0].shape_args.points).toEqual([
      [0.375, 0.125],
      [0.875, 0.625],
    ]);
  });

  it("gives every ghost a distinct id", () => {
    const ghosts = buildGhostRecords([makeEntry(), makeEntry()], [0, 0]);
    expect(ghosts.map((g) => g.id)).toEqual(["placement-ghost-0", "placement-ghost-1"]);
  });

  it("keeps ellipse radii untouched while moving its center", () => {
    const ellipse = makeEntry({
      shape_type: IMAGE_ELLIPSE,
      shape_args: {
        points: [
          [0.25, 0.25],
          [0.125, 0.25],
        ],
      },
    });
    const [ghost] = buildGhostRecords([ellipse], [0.25, 0.25]);
    expect(ghost.shape_args.points).toEqual([
      [0.5, 0.5],
      [0.125, 0.25],
    ]);
  });
});

// ── Armed state ────────────────────────────────────────────────────────────

describe("placement.isActive", () => {
  it("is false when nothing was armed", () => {
    expect(placement.isActive).toBe(false);
    expect(placement.ghostRecords).toEqual([]);
  });

  it("does not arm when the clipboard is empty", () => {
    mockClipboard.hasData = false;
    placement.arm();
    expect(placement.isActive).toBe(false);
    expect(mockModeListeners.size).toBe(0);
  });

  it("arms when the clipboard has data", () => {
    armWith();
    expect(placement.isActive).toBe(true);
    expect(placement.ghostRecords).toHaveLength(1);
  });

  it("disarms when the clipboard is cleared underneath it", () => {
    armWith();
    mockClipboard.hasData = false;
    mockClipboard.annotations = null;
    expect(placement.isActive).toBe(false);
    expect(placement.ghostRecords).toEqual([]);
  });
});

describe("placement.ghostRecords", () => {
  it("follows the pointer", () => {
    armWith([makeEntry()], [0.5, 0.5]);

    mockCursor.value = [0.625, 0.5];
    expect(placement.ghostRecords[0].shape_args.points).toEqual([
      [0.375, 0.25],
      [0.875, 0.75],
    ]);

    mockCursor.value = [0.5, 0.75];
    expect(placement.ghostRecords[0].shape_args.points).toEqual([
      [0.25, 0.5],
      [0.75, 1.0],
    ]);
  });

  it("returns an empty array while inactive", () => {
    expect(placement.ghostRecords).toEqual([]);
  });
});

describe("placement.cancel", () => {
  it("leaves placement without touching the clipboard", () => {
    armWith();
    placement.cancel();
    expect(placement.isActive).toBe(false);
    expect(placement.ghostRecords).toEqual([]);
    expect(mockClipboard.hasData).toBe(true);
    expect(mockClipboard.annotations).toHaveLength(1);
  });

  it("can re-arm from the same clipboard", () => {
    armWith();
    placement.cancel();
    placement.arm();
    expect(placement.isActive).toBe(true);
  });
});

// ── Invalidation hooks ─────────────────────────────────────────────────────

describe("placement invalidation", () => {
  it("cancels on a driver mode change", () => {
    armWith();
    expect(mockModeListeners.size).toBe(1);
    for (const cb of mockModeListeners) cb(MODE_EVENT);
    expect(placement.isActive).toBe(false);
  });

  it("stays armed when the undo stack was not touched (the copy call itself)", () => {
    armWith();
    expect(mockStackListeners.size).toBe(1);
    // A copy pushes nothing onto the stack — tops are unchanged.
    for (const cb of mockStackListeners) cb();
    expect(placement.isActive).toBe(true);
  });

  it("cancels when the undo stack top changes (undo / another action)", () => {
    armWith();
    mockStacks.undo.push({ action: {} });
    for (const cb of mockStackListeners) cb();
    expect(placement.isActive).toBe(false);
  });

  it("cancels when the redo stack top changes", () => {
    armWith();
    mockStacks.redo.push({ action: {} });
    for (const cb of mockStackListeners) cb();
    expect(placement.isActive).toBe(false);
  });

  it("does not re-subscribe on repeated arm() calls for the same driver", () => {
    armWith();
    placement.arm();
    expect(mockModeListeners.size).toBe(1);
    expect(mockStackListeners.size).toBe(1);
  });

  it("reset() cancels and drops the subscriptions", () => {
    armWith();
    placement.reset();
    expect(placement.isActive).toBe(false);
    expect(mockModeListeners.size).toBe(0);
    expect(mockStackListeners.size).toBe(0);
  });
});


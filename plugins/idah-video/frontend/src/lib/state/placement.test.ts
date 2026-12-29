// ---------------------------------------------------------------------------
// placement.test.ts — Unit tests for the copy/paste ghost placement state
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";
import { VIDEO_BOUNDING_BOX, VIDEO_FRAME } from "$lib/types";

// ── Hoisted mutable state for mocks ────────────────────────────────────────
const mockClipboard = vi.hoisted(() => ({
  hasData: false,
  annotations: null as any,
  centroid: [0, 0] as [number, number],
  copyFrame: 0,
}));
const mockCursor = vi.hoisted(() => ({ value: [0.5, 0.5] as [number, number] }));
const mockDisplayedFrame = vi.hoisted(() => ({ value: 0 }));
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
    video: {
      get displayedFrame() {
        return mockDisplayedFrame;
      },
    },
  },
}));
vi.mock("$lib/state/driver.svelte", () => ({ getDriver: () => mockDriver }));

import { placement, computePlacementDelta, buildGhostRecords } from "./placement.svelte";

// ── Helpers ────────────────────────────────────────────────────────────────

/** A bbox whose keyframes sit at 10/15/20, geometry at frame 15 = [[0.25,0.25],[0.75,0.75]]. */
function makeEntry(overrides: Record<string, unknown> = {}) {
  return {
    shape_type: VIDEO_BOUNDING_BOX,
    shape_args: {
      start: 10,
      end: 20,
      frames: [
        {
          frame: 10,
          angle: 0,
          points: [
            [0, 0],
            [1, 1],
          ],
        },
        {
          frame: 15,
          angle: 0,
          points: [
            [0.25, 0.25],
            [0.75, 0.75],
          ],
        },
        {
          frame: 20,
          angle: 0,
          points: [
            [0.5, 0.5],
            [1, 1],
          ],
        },
      ],
    },
    category: "person",
    properties: { key: "value" },
    metadata: { group_id: "g-1" },
    centroidOffset: [0, 0],
    groupId: "g-1",
    ...overrides,
  };
}

/** Put data in the clipboard and arm the ghost. */
function armWith(entries: any[] = [makeEntry()], centroid: [number, number] = [0.5, 0.5], copyFrame = 15): void {
  mockClipboard.hasData = true;
  mockClipboard.annotations = entries;
  mockClipboard.centroid = centroid;
  mockClipboard.copyFrame = copyFrame;
  placement.arm();
}

const MODE_EVENT = { oldValue: "editor", newValue: "review" };

beforeEach(() => {
  placement.reset();
  mockClipboard.hasData = false;
  mockClipboard.annotations = null;
  mockClipboard.centroid = [0, 0];
  mockClipboard.copyFrame = 0;
  mockCursor.value = [0.5, 0.5];
  mockDisplayedFrame.value = 0;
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
});

describe("buildGhostRecords", () => {
  it("previews the copyFrame geometry translated by the delta at the given frame", () => {
    const ghosts = buildGhostRecords([makeEntry()], [0.125, 0], 15, 40);

    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].id).toBe("placement-ghost-0");
    expect(ghosts[0].shape_type).toBe(VIDEO_BOUNDING_BOX);
    expect(ghosts[0].category).toBe("person");
    expect(ghosts[0].properties).toEqual({ key: "value" });

    const args = ghosts[0].shape_args as any;
    expect(args.start).toBe(40);
    expect(args.end).toBe(40);
    expect(args.frames).toEqual([
      {
        frame: 40,
        angle: 0,
        points: [
          [0.375, 0.25],
          [0.875, 0.75],
        ],
      },
    ]);
  });

  it("skips entries that have no geometry at copyFrame (non-anchor group segments)", () => {
    const outOfRange = makeEntry({
      shape_args: {
        start: 50,
        end: 60,
        frames: [
          {
            frame: 50,
            angle: 0,
            points: [
              [0, 0],
              [1, 1],
            ],
          },
        ],
      },
    });
    const ghosts = buildGhostRecords([makeEntry(), outOfRange], [0, 0], 15, 40);
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].id).toBe("placement-ghost-0");
  });

  it("skips per-frame tags (they carry no geometry)", () => {
    const tag = {
      shape_type: VIDEO_FRAME,
      shape_args: { start: 15, end: 15, frames: [] },
      category: "weather/sunny",
      properties: undefined,
    };
    expect(buildGhostRecords([tag], [0, 0], 15, 40)).toEqual([]);
  });

  it("gives every ghost a distinct id", () => {
    const ghosts = buildGhostRecords([makeEntry(), makeEntry()], [0, 0], 15, 40);
    expect(ghosts.map((g) => g.id)).toEqual(["placement-ghost-0", "placement-ghost-1"]);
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
    armWith([makeEntry()], [0.5, 0.5], 15);

    mockCursor.value = [0.625, 0.5];
    expect((placement.ghostRecords[0].shape_args as any).frames[0].points).toEqual([
      [0.375, 0.25],
      [0.875, 0.75],
    ]);
  });

  it("is drawn on the displayed frame", () => {
    armWith([makeEntry()], [0.5, 0.5], 15);

    mockDisplayedFrame.value = 33;
    const args = placement.ghostRecords[0].shape_args as any;
    expect(args.start).toBe(33);
    expect(args.end).toBe(33);
    expect(args.frames[0].frame).toBe(33);
  });

  it("stays armed when the displayed frame changes", () => {
    armWith([makeEntry()], [0.5, 0.5], 15);
    mockDisplayedFrame.value = 80;
    expect(placement.isActive).toBe(true);
    expect(placement.ghostRecords).toHaveLength(1);
  });
});

describe("placement.cancel", () => {
  it("leaves placement without touching the clipboard", () => {
    armWith();
    placement.cancel();
    expect(placement.isActive).toBe(false);
    expect(placement.ghostRecords).toEqual([]);
    expect(mockClipboard.hasData).toBe(true);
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

  it("reset() cancels and drops the subscriptions", () => {
    armWith();
    placement.reset();
    expect(placement.isActive).toBe(false);
    expect(mockModeListeners.size).toBe(0);
    expect(mockStackListeners.size).toBe(0);
  });
});


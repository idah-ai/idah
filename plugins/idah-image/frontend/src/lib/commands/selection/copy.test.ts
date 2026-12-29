// ---------------------------------------------------------------------------
// copy.test.ts — idah-image:selection.copy
//
// Copy stores the selected annotations in the clipboard, computes the anchor
// centroid from positional points only (ellipse radii excluded) and ARMS the
// placement ghost so the copy follows the pointer.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";
import { clipboard } from "$lib/state/clipboard.svelte";
import { register as registerCopy } from "./copy";
import { IMAGE_BOUNDING_BOX, IMAGE_ELLIPSE } from "$lib/types";

// ── Hoisted mutable state for mocks ────────────────────────────────────────
const mockDataItems = vi.hoisted(() => [] as any[]);
const mockSelectedAnnotationIds = vi.hoisted(() => new Set<string>());
const mockPlacementArm = vi.hoisted(() => vi.fn());
const mockRegister = vi.hoisted(() => vi.fn());

// ── Mocks ──────────────────────────────────────────────────────────────────
vi.mock("$lib/state/data.svelte", () => ({
  data: {
    annotations: {
      get items() {
        return mockDataItems;
      },
    },
  },
}));

vi.mock("$lib/state/selection.svelte", () => ({
  selection: {
    get selectedAnnotationIds() {
      return mockSelectedAnnotationIds;
    },
  },
}));

vi.mock("$lib/state/placement.svelte", () => ({ placement: { arm: mockPlacementArm } }));

vi.mock("$lib/state/editor.svelte", () => ({ isEditable: () => true }));

// ── Helpers ────────────────────────────────────────────────────────────────

function runCopy(): void {
  let callback: ((opts?: Record<string, unknown>) => any) | undefined;
  mockRegister.mockImplementation((opts: any) => {
    callback = opts.callback;
  });
  const mockDriver = { command: { register: mockRegister } };
  registerCopy(mockDriver as any);
  callback!().do();
}

beforeEach(() => {
  mockDataItems.splice(0, mockDataItems.length);
  mockSelectedAnnotationIds.clear();
  mockPlacementArm.mockReset();
  mockRegister.mockReset();
  clipboard.clear();
});

describe("idah-image:selection.copy", () => {
  it("stores the selected annotation and arms the placement ghost", () => {
    mockDataItems.push({
      id: "ann-1",
      shape_type: IMAGE_BOUNDING_BOX,
      shape_args: {
        points: [
          [0.25, 0.25],
          [0.75, 0.75],
        ],
      },
      category: "person",
    });
    mockSelectedAnnotationIds.add("ann-1");

    runCopy();

    expect(clipboard.hasData).toBe(true);
    expect(clipboard.annotations).toHaveLength(1);
    expect(clipboard.centroid).toEqual([0.5, 0.5]);
    expect(mockPlacementArm).toHaveBeenCalledTimes(1);
  });

  it("computes the centroid from positional points only (ellipse radii excluded)", () => {
    mockDataItems.push({
      id: "ellipse-1",
      shape_type: IMAGE_ELLIPSE,
      shape_args: {
        points: [
          [0.5, 0.5],
          [1, 1], // radii — must not drag the centroid
        ],
      },
      category: "car",
    });
    mockSelectedAnnotationIds.add("ellipse-1");

    runCopy();

    expect(clipboard.centroid).toEqual([0.5, 0.5]);
  });

  it("does nothing (and does not arm) when nothing is selected", () => {
    mockDataItems.push({
      id: "ann-1",
      shape_type: IMAGE_BOUNDING_BOX,
      shape_args: {
        points: [
          [0, 0],
          [1, 1],
        ],
      },
      category: "person",
    });

    runCopy();

    expect(clipboard.hasData).toBe(false);
    expect(mockPlacementArm).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// utils/hit-test-stack.test.ts — Tests for stack hit-testing
// ---------------------------------------------------------------------------
import { describe, it, expect } from "vitest";
import { hitTestStack } from "./hit-test-stack";
import type { IAnnotationRecord } from "$idah/v2/types";

function makeAnn(
  id: string,
  shapeType: string,
  points: number[][],
  extra: Record<string, unknown> = {},
): IAnnotationRecord {
  return {
    id,
    shape_type: shapeType,
    shape_args: { points, ...extra },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    annotation_id: id,
    entry_id: "entry-1",
    dataset_id: "ds-1",
    created_by_id: "user-1",
    properties: {},
  } as unknown as IAnnotationRecord;
}

describe("hitTestStack", () => {
  const W = 1920;
  const H = 1080;
  const SCALE = 1; // default viewport scale for tests

  it("returns empty array for empty annotations", () => {
    const result = hitTestStack([0.5, 0.5], [], W, H, SCALE);
    expect(result).toEqual([]);
  });

  it("returns the topmost annotation when cursor is inside a single bbox", () => {
    // A bbox covering most of the image
    const anns = [makeAnn("a1", "idah-image:bounding-box", [
      [0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9],
    ])];
    const result = hitTestStack([0.5, 0.5], anns, W, H, SCALE);
    expect(result).toEqual(["a1"]);
  });

  it("returns empty when cursor is outside all bboxes", () => {
    const anns = [makeAnn("a1", "idah-image:bounding-box", [
      [0.1, 0.1], [0.3, 0.1], [0.3, 0.3], [0.1, 0.3],
    ])];
    const result = hitTestStack([0.8, 0.8], anns, W, H, SCALE);
    expect(result).toEqual([]);
  });

  it("returns stacked annotations topmost first for overlapping bboxes", () => {
    // Two overlapping bboxes — a1 is larger (bottom), a2 is smaller (top)
    const anns = [
      makeAnn("a1", "idah-image:bounding-box", [
        [0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9],
      ]),
      makeAnn("a2", "idah-image:bounding-box", [
        [0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8],
      ]),
    ];
    // Cursor is inside both — topmost (a2) should come first
    const result = hitTestStack([0.5, 0.5], anns, W, H, SCALE);
    expect(result).toEqual(["a2", "a1"]);
  });

  it("returns stacked annotations for polygons", () => {
    const anns = [
      makeAnn("p1", "idah-image:polygon", [
        [0.1, 0.1], [0.5, 0.05], [0.9, 0.1], [0.85, 0.9], [0.15, 0.9],
      ]),
      makeAnn("p2", "idah-image:polygon", [
        [0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8],
      ]),
    ];
    const result = hitTestStack([0.5, 0.5], anns, W, H, SCALE);
    expect(result).toEqual(["p2", "p1"]);
  });

  it("detects circles correctly", () => {
    const anns = [makeAnn("c1", "idah-image:circle", [[0.5, 0.5]], { radius: 0.3 })];
    // Inside circle
    expect(hitTestStack([0.5, 0.5], anns, W, H, SCALE)).toEqual(["c1"]);
    // Outside circle
    expect(hitTestStack([0.9, 0.9], anns, W, H, SCALE)).toEqual([]);
  });

  it("detects ellipses correctly", () => {
    const anns = [makeAnn("e1", "idah-image:ellipse", [[0.5, 0.5], [0.3, 0.2]])];
    // Inside ellipse
    expect(hitTestStack([0.5, 0.5], anns, W, H, SCALE)).toEqual(["e1"]);
    // Outside ellipse
    expect(hitTestStack([0.9, 0.9], anns, W, H, SCALE)).toEqual([]);
  });

  it("detects a rotated bounding box", () => {
    // A bbox centered at 0.5,0.5 rotated 45° — its AABB covers most of the image
    const angle = Math.PI / 4;
    const cx = 0.5, cy = 0.5;
    const hw = 0.2, hh = 0.1; // half-width, half-height
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const pts: [number, number][] = [
      [cx - hw * cos + hh * sin, cy - hw * sin - hh * cos],
      [cx + hw * cos + hh * sin, cy + hw * sin - hh * cos],
      [cx + hw * cos - hh * sin, cy + hw * sin + hh * cos],
      [cx - hw * cos - hh * sin, cy - hw * sin + hh * cos],
    ];
    const anns = [makeAnn("r1", "idah-image:bounding-box", pts, { angle })];
    // Center should be inside the rotated box
    expect(hitTestStack([0.5, 0.5], anns, W, H, SCALE)).toEqual(["r1"]);
    // Far corner should be outside
    expect(hitTestStack([0.05, 0.05], anns, W, H, SCALE)).toEqual([]);
  });

  it("detects a rotated ellipse", () => {
    const angle = Math.PI / 4;
    const anns = [makeAnn("re1", "idah-image:ellipse", [[0.5, 0.5], [0.3, 0.1]], { angle })];
    // Center should be inside
    expect(hitTestStack([0.5, 0.5], anns, W, H, SCALE)).toEqual(["re1"]);
    // Far outside
    expect(hitTestStack([0.95, 0.95], anns, W, H, SCALE)).toEqual([]);
  });

  it("misses a line when cursor is far from it", () => {
    // A line from (0.1, 0.1) to (0.2, 0.2) — small line in top-left
    const anns = [makeAnn("l1", "idah-image:line", [[0.1, 0.1], [0.2, 0.2]])];
    // Cursor at bottom-right — far from the line
    expect(hitTestStack([0.9, 0.9], anns, W, H, SCALE)).toEqual([]);
  });

  it("detects lines correctly", () => {
    // A line from top-left to bottom-right
    const anns = [makeAnn("l1", "idah-image:line", [[0.1, 0.1], [0.9, 0.9]])];
    // Near the line
    expect(hitTestStack([0.3, 0.3], anns, W, H, SCALE)).toEqual(["l1"]);
  });

  it("ignores mask annotations (not supported for stacking)", () => {
    const anns = [
      makeAnn("m1", "idah-image:mask", [[0, 0]]),
      makeAnn("b1", "idah-image:bounding-box", [
        [0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9],
      ]),
    ];
    const result = hitTestStack([0.5, 0.5], anns, W, H, SCALE);
    expect(result).toEqual(["b1"]); // Mask should be ignored
  });

  it("returns empty when media dimensions are zero", () => {
    const anns = [makeAnn("a1", "idah-image:bounding-box", [
      [0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9],
    ])];
    expect(hitTestStack([0.5, 0.5], anns, 0, 100, SCALE)).toEqual([]);
    expect(hitTestStack([0.5, 0.5], anns, 100, 0, SCALE)).toEqual([]);
  });
});

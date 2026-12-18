// ---------------------------------------------------------------------------
// label.spec.ts — Unit tests for category label text and anchor geometry
// ---------------------------------------------------------------------------
import { describe, it, expect } from "vitest";
import { annotationLabel, isAnnotationLabelVisible, labelAnchorPx } from "./label";
import { VIDEO_BOUNDING_BOX, VIDEO_POLYGON } from "$lib/types";

const W = 1000;
const H = 500;

/** Unrotated AABB corners in [tl, tr, br, bl] order. */
const box = (x1: number, y1: number, x2: number, y2: number) => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
];

/** A video shape with explicit keyframes. */
const shape = (type: string, frames: { frame: number; points: number[][]; angle?: number }[]) => ({
  start: frames[0].frame,
  end: frames[frames.length - 1].frame,
  frames,
});

describe("labelAnchorPx", () => {
  describe("bounding box", () => {
    it("returns the box centre at an exact keyframe", () => {
      const ann = { shape_type: VIDEO_BOUNDING_BOX, shape_args: shape(VIDEO_BOUNDING_BOX, [{ frame: 0, points: box(0.2, 0.4, 0.6, 0.8) }]) };
      expect(labelAnchorPx(ann, W, H, 0, 5)).toEqual([205, 205]);
    });

    it("is unaffected by corner ordering", () => {
      const pts = [[0.6, 0.8], [0.2, 0.8], [0.2, 0.4], [0.6, 0.4]];
      const ann = { shape_type: VIDEO_BOUNDING_BOX, shape_args: shape(VIDEO_BOUNDING_BOX, [{ frame: 0, points: pts }]) };
      expect(labelAnchorPx(ann, W, H, 0, 5)).toEqual([205, 205]);
    });

    // The whole reason video needs its own variant: the anchor must track the
    // interpolated position while scrubbing, not sit at a stored keyframe.
    it("follows the interpolated position between keyframes", () => {
      const ann = {
        shape_type: VIDEO_BOUNDING_BOX,
        shape_args: shape(VIDEO_BOUNDING_BOX, [
          { frame: 0, points: box(0.0, 0.0, 0.2, 0.2) },
          { frame: 10, points: box(0.4, 0.4, 0.6, 0.6) },
        ]),
      };
      const start = labelAnchorPx(ann, W, H, 0, 5)!;
      const mid = labelAnchorPx(ann, W, H, 5, 5)!;
      const end = labelAnchorPx(ann, W, H, 10, 5)!;

      // Inset corners of the two keyframe boxes.
      expect(start).toEqual([5, 5]);
      expect(end).toEqual([405, 205]);
      // Halfway between the two keyframes.
      expect(mid[0]).toBeCloseTo(205, 6);
      expect(mid[1]).toBeCloseTo(105, 6);
      expect(mid[0]).toBeGreaterThan(start[0]);
      expect(mid[0]).toBeLessThan(end[0]);
    });

    it("returns null outside the annotation's frame range", () => {
      const ann = {
        shape_type: VIDEO_BOUNDING_BOX,
        shape_args: shape(VIDEO_BOUNDING_BOX, [
          { frame: 10, points: box(0.2, 0.2, 0.4, 0.4) },
          { frame: 20, points: box(0.2, 0.2, 0.4, 0.4) },
        ]),
      };
      expect(labelAnchorPx(ann, W, H, 5, 5)).toBeNull();
      expect(labelAnchorPx(ann, W, H, 25, 5)).toBeNull();
      expect(labelAnchorPx(ann, W, H, 15, 5)).not.toBeNull();
    });

    it("rotates the inset corner around the box centre", () => {
      const points = box(0.3, 0.3, 0.5, 0.7);
      const shape_type = VIDEO_BOUNDING_BOX;
      const shape_args = shape(shape_type, [{ frame: 0, points, angle: Math.PI / 2 }]);
      const rotated = labelAnchorPx({ shape_type, shape_args }, W, H, 0, 5)!;
      expect(rotated[0]).toBeCloseTo(495);
      expect(rotated[1]).toBeCloseTo(155);
    });

    it("returns null for an incomplete corner set", () => {
      const ann = { shape_type: VIDEO_BOUNDING_BOX, shape_args: shape(VIDEO_BOUNDING_BOX, [{ frame: 0, points: [[0.1, 0.1]] }]) };
      expect(labelAnchorPx(ann, W, H, 0, 5)).toBeNull();
    });
  });

  describe("polygon", () => {
    it("insets the polygon anchor near its upper-left vertex", () => {
      const ann = {
        shape_type: VIDEO_POLYGON,
        shape_args: shape(VIDEO_POLYGON, [{ frame: 0, points: [[0.3, 0.3], [0.5, 0.3], [0.5, 0.7], [0.3, 0.7]] }]),
      };
      const center = labelAnchorPx(ann, W, H, 0, 5)!;
      expect(center[0]).toBeCloseTo(300 + 5 * Math.SQRT1_2);
      expect(center[1]).toBeCloseTo(150 + 5 * Math.SQRT1_2);
    });

    it("returns null for a degenerate polygon", () => {
      const ann = { shape_type: VIDEO_POLYGON, shape_args: shape(VIDEO_POLYGON, [{ frame: 0, points: [[0.1, 0.1]] }]) };
      expect(labelAnchorPx(ann, W, H, 0, 5)).toBeNull();
    });
  });

  describe("missing geometry and unknown shapes", () => {
    it("returns null when there are no keyframes", () => {
      expect(labelAnchorPx({ shape_type: VIDEO_BOUNDING_BOX, shape_args: { start: 0, end: 10, frames: [] } }, W, H, 0, 5)).toBeNull();
    });

    it("returns null when there is no shape at all", () => {
      expect(labelAnchorPx({}, W, H, 0, 5)).toBeNull();
    });

    it("returns null for an unrecognised shape type", () => {
      const ann = { shape_type: "idah-video:something-new", shape_args: shape("idah-video:something-new", [{ frame: 0, points: box(0.1, 0.1, 0.2, 0.2) }]) };
      expect(labelAnchorPx(ann, W, H, 0, 5)).toBeNull();
    });
  });
});

describe("annotationLabel", () => {
  const config = [
    { id: "vehicle/commercial/truck", label: "Truck" },
    { id: "car", label: "Car" },
    { id: "vehicle/van", label: "" },
  ];
  const lookup = (id: string) => config.find((c) => c.id === id) ?? null;

  it("returns null when the annotation has no category", () => {
    expect(annotationLabel({ category: undefined }, lookup)).toBeNull();
    expect(annotationLabel({}, lookup)).toBeNull();
  });

  // REGRESSION: categoryValueToLabel(value) with one argument POPS the leaf
  // segment. Calling it without the replacement label silently truncates every
  // label to its parent path — "Vehicle / Commercial" instead of the full path.
  it("keeps the full path including the leaf segment", () => {
    const result = annotationLabel({ category: "vehicle/commercial/truck" }, lookup);
    expect(result).toEqual({ text: "Vehicle / Commercial / Truck", segments: ["Vehicle", "Commercial", "Truck"], unresolved: false });
    expect(result!.text).not.toBe("Vehicle / Commercial");
  });

  it("uses the config label for the leaf, not the raw id segment", () => {
    const withRename = [{ id: "vehicle/commercial/truck", label: "Heavy Goods Vehicle" }];
    const result = annotationLabel(
      { category: "vehicle/commercial/truck" },
      (id) => withRename.find((c) => c.id === id) ?? null,
    );
    expect(result!.text).toBe("Vehicle / Commercial / Heavy Goods Vehicle");
  });

  it("uses the configured display labels for root, intermediate, and leaf categories", () => {
    const labels = new Map([
      ["vehicle", "Road Vehicles"],
      ["vehicle/commercial", "Commercial Fleet"],
      ["vehicle/commercial/truck", "Delivery Truck / Lorry"],
    ]);
    const result = annotationLabel({ category: "vehicle/commercial/truck" }, (id) => ({
      id,
      label: labels.get(id),
    }));

    expect(result).toEqual({
      text: "Road Vehicles / Commercial Fleet / Delivery Truck / Lorry",
      segments: ["Road Vehicles", "Commercial Fleet", "Delivery Truck / Lorry"],
      unresolved: false,
    });
  });

  it("matches the sidebar for a synthetic parent and a configured lowercase label", () => {
    const category = { id: "check-cate/internal-new", label: "new" };
    const result = annotationLabel({ category: category.id }, (id) => id === category.id ? category : null);

    expect(result).toEqual({
      text: "Check Cate / New",
      segments: ["Check Cate", "New"],
      unresolved: false,
    });
  });

  it("falls back independently when a hierarchy level has no display label", () => {
    const result = annotationLabel({ category: "vehicle/commercial/truck" }, (id) => {
      if (id === "vehicle") return { id, label: "Road Vehicles" };
      if (id === "vehicle/commercial/truck") return { id, label: "" };
      return null;
    });

    expect(result?.segments).toEqual(["Road Vehicles", "Commercial", "Truck"]);
    expect(result?.unresolved).toBe(false);
  });

  it("keeps slashes in a configured label within one hierarchy segment", () => {
    const result = annotationLabel({ category: "vehicle/hatchback" }, (id) =>
      id === "vehicle/hatchback" ? { id, label: "Compact car / hatchback" } : null,
    );

    expect(result).toEqual({
      text: "Vehicle / Compact Car / Hatchback",
      segments: ["Vehicle", "Compact Car / Hatchback"],
      unresolved: false,
    });
  });

  it("handles a single-segment category", () => {
    expect(annotationLabel({ category: "car" }, lookup)).toEqual({ text: "Car", segments: ["Car"], unresolved: false });
  });

  it("falls back to the capitalized leaf when the config label is empty", () => {
    expect(annotationLabel({ category: "vehicle/van" }, lookup)).toEqual({
      text: "Vehicle / Van",
      segments: ["Vehicle", "Van"],
      unresolved: false,
    });
  });

  it("flags a category that is set but missing from the config", () => {
    expect(annotationLabel({ category: "vehicle/commercial/bus" }, lookup)).toEqual({
      text: "Vehicle / Commercial / Bus",
      segments: ["Vehicle", "Commercial", "Bus"],
      unresolved: true,
    });
  });

  it("flags an unknown single-segment category", () => {
    expect(annotationLabel({ category: "boat" }, lookup)).toEqual({ text: "Boat", segments: ["Boat"], unresolved: true });
  });
});

describe("isAnnotationLabelVisible", () => {
  it("always shows unresolved labels when category labels are disabled", () => {
    expect(isAnnotationLabelVisible({ text: "Missing", segments: ["Missing"], unresolved: true }, "never", false)).toBe(true);
  });

  it("keeps resolved labels hidden when category labels are disabled", () => {
    expect(isAnnotationLabelVisible({ text: "Car", segments: ["Car"], unresolved: false }, "never", true)).toBe(false);
  });
});

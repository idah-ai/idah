// ---------------------------------------------------------------------------
// label.spec.ts — Unit tests for category label text and anchor geometry
// ---------------------------------------------------------------------------
import { describe, it, expect, vi } from "vitest";
import * as polylabel from "./math/polylabel";
import { pointInPolygon } from "$lib/components/App/Viewport/Shapes/Polygon/utils";
import type { Point } from "./math/point";
import { wrapTextWith } from "./text-wrap";
import { annotationHasErrors, annotationLabel, buildLabelLines, isAnnotationLabelVisible, prepareLabelAnchor } from "./label";
import { IMAGE_BOUNDING_BOX, IMAGE_CIRCLE, IMAGE_ELLIPSE, IMAGE_LINE, IMAGE_MASK, IMAGE_POLYGON } from "$lib/types";

const W = 1000;
const H = 500;

/** Unrotated AABB corners in [tl, tr, br, bl] order. */
const box = (x1: number, y1: number, x2: number, y2: number) => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
];

function labelAnchorPx(ann: Parameters<typeof prepareLabelAnchor>[0], w: number, h: number, inset: number) {
  return prepareLabelAnchor(ann, w, h)?.(inset) ?? null;
}

describe("buildLabelLines", () => {
  const wrap = (text: string) => wrapTextWith(text, 10, (line) => line.length);

  it("leaves a single category unchanged", () => {
    expect(buildLabelLines(["SUV"], wrap)).toEqual([{ text: "SUV", isParent: false }]);
  });

  it("adds a separator only to the parent", () => {
    expect(buildLabelLines(["Vehicle", "Car"], wrap)).toEqual([
      { text: "Vehicle /", isParent: true },
      { text: "Car", isParent: false },
    ]);
  });

  it("marks every parent in a nested path", () => {
    expect(buildLabelLines(["Vehicle", "Car", "SUV"], wrap)).toEqual([
      { text: "Vehicle /", isParent: true },
      { text: "Car /", isParent: true },
      { text: "SUV", isParent: false },
    ]);
  });

  it("keeps the separator on the final wrapped parent line", () => {
    expect(buildLabelLines(["Heavy commercial", "Truck"], wrap)).toEqual([
      { text: "Heavy", isParent: true },
      { text: "commercial /", isParent: true },
      { text: "Truck", isParent: false },
    ]);
  });

  it("keeps every wrapped leaf line free of separators", () => {
    expect(buildLabelLines(["Vehicle", "Delivery truck"], wrap)).toEqual([
      { text: "Vehicle /", isParent: true },
      { text: "Delivery", isParent: false },
      { text: "truck", isParent: false },
    ]);
  });
});

describe("prepareLabelAnchor", () => {
  describe("bounding box", () => {
    it("returns the inset top-left of the box in media pixels", () => {
      const ann = { shape_type: IMAGE_BOUNDING_BOX, shape_args: { points: box(0.2, 0.4, 0.6, 0.8) } };
      expect(labelAnchorPx(ann, W, H, 5)).toEqual([205, 205]);
    });

    it("is unaffected by corner ordering", () => {
      const ann = {
        shape_type: IMAGE_BOUNDING_BOX,
        shape_args: {
          points: [
            [0.6, 0.8],
            [0.2, 0.8],
            [0.2, 0.4],
            [0.6, 0.4],
          ],
        },
      };
      expect(labelAnchorPx(ann, W, H, 5)).toEqual([205, 205]);
    });

    it.each([
      [0, 205, 205],
      [45, 400 - 290 * Math.SQRT1_2, 300 - 100 * Math.SQRT1_2],
      [90, 305, 105],
      [180, 205, 205],
      [270, 305, 105],
    ])("anchors a non-square box at the screen upper left at %i degrees", (degrees, x, y) => {
      const points = box(0.2, 0.4, 0.6, 0.8);
      const angle = (degrees * Math.PI) / 180;
      const shape_type = IMAGE_BOUNDING_BOX;
      const shape_args = { points, angle };
      const anchor = labelAnchorPx({ shape_type, shape_args }, W, H, 5)!;
      expect(anchor[0]).toBeCloseTo(x);
      expect(anchor[1]).toBeCloseTo(y);
    });

    it("clamps the inset at the centre of a tiny rotated box", () => {
      const points = box(0, 0, 0.004, 0.008);
      const angle = Math.PI / 4;
      const shape_type = IMAGE_BOUNDING_BOX;
      const shape_args = { points, angle };
      expect(labelAnchorPx({ shape_type, shape_args }, W, H, 5)).toEqual([2, 2]);
    });

    it("follows a moved and resized box", () => {
      const ann = { shape_type: IMAGE_BOUNDING_BOX, shape_args: { points: box(0.25, 0.3, 0.65, 0.8) } };
      expect(labelAnchorPx(ann, W, H, 5)).toEqual([255, 155]);
    });

    it("returns null when points are missing or incomplete", () => {
      expect(labelAnchorPx({ shape_type: IMAGE_BOUNDING_BOX }, W, H, 5)).toBeNull();
      expect(
        labelAnchorPx({ shape_type: IMAGE_BOUNDING_BOX, shape_args: { points: [[0.1, 0.1]] } }, W, H, 5),
      ).toBeNull();
    });
  });

  describe("ellipse", () => {
    it("uses the upper-left arc and swaps the radii at a quarter turn", () => {
      const shape_type = IMAGE_ELLIPSE;
      const points = [
        [0.5, 0.5],
        [0.2, 0.1],
      ];
      const anchor = labelAnchorPx({ shape_type, shape_args: { points } }, W, H, 5)!;
      expect(anchor[0]).toBeCloseTo(500 - 195 * Math.SQRT1_2);
      expect(anchor[1]).toBeCloseTo(250 - 45 * Math.SQRT1_2);
      const rotated = labelAnchorPx({ shape_type, shape_args: { points, angle: Math.PI / 2 } }, W, H, 5)!;
      expect(rotated[0]).toBeCloseTo(500 - 45 * Math.SQRT1_2);
      expect(rotated[1]).toBeCloseTo(250 - 195 * Math.SQRT1_2);
    });

    it.each([0, 45, 90, 180, 270, 135])("stays inside the upper-left quadrant at %i degrees", (degrees) => {
      const angle = (degrees * Math.PI) / 180;
      const points = [
        [0.5, 0.5],
        [0.2, 0.1],
      ];
      const [x, y] = labelAnchorPx({ shape_type: IMAGE_ELLIPSE, shape_args: { points, angle } }, W, H, 5)!;
      expect(x).toBeLessThan(500);
      expect(y).toBeLessThan(250);
      const dx = (x - 500) * Math.cos(angle) + (y - 250) * Math.sin(angle);
      const dy = (y - 250) * Math.cos(angle) - (x - 500) * Math.sin(angle);
      expect(Math.hypot(dx / 200, dy / 50)).toBeLessThan(1);
    });

    it("centres a tiny ellipse when the inset consumes both radii", () => {
      const shape_args = {
        points: [
          [0.5, 0.5],
          [0.002, 0.004],
        ],
        angle: Math.PI / 4,
      };
      expect(labelAnchorPx({ shape_type: IMAGE_ELLIPSE, shape_args }, W, H, 5)).toEqual([500, 250]);
    });

    it("returns null when the radii point is missing", () => {
      expect(labelAnchorPx({ shape_type: IMAGE_ELLIPSE, shape_args: { points: [[0.5, 0.5]] } }, W, H, 5)).toBeNull();
      expect(labelAnchorPx({ shape_type: IMAGE_ELLIPSE }, W, H, 5)).toBeNull();
    });
  });

  describe("circle", () => {
    it("uses the radius to inset from the upper-left arc", () => {
      const ann = { shape_type: IMAGE_CIRCLE, shape_args: { points: [[0.5, 0.5]], radius: 0.1 } };
      const anchor = labelAnchorPx(ann, W, H, 5)!;
      expect(anchor[0]).toBeCloseTo(500 - 45 * Math.SQRT1_2);
      expect(anchor[1]).toBeCloseTo(250 - 45 * Math.SQRT1_2);
    });

    it("returns null with no centre point", () => {
      expect(labelAnchorPx({ shape_type: IMAGE_CIRCLE, shape_args: { points: [] } }, W, H, 5)).toBeNull();
    });
  });

  describe("polygon and line", () => {
    it("falls back to the visual centre when the inset crosses a concave notch", () => {
      // The upper-left vertex is on the narrow arm of this U. The centre is in the wide arm.
      const pixels: Point[] = [
        [0, 0],
        [10, 0],
        [10, 90],
        [40, 90],
        [40, 0],
        [120, 0],
        [120, 100],
        [0, 100],
      ];
      const points = pixels.map(([x, y]) => [x / W, y / H]);
      const center = polylabel.polygonVisualCenter(pixels);
      const inset = 25;
      const fraction = inset / Math.hypot(...center);
      const candidate: Point = [center[0] * fraction, center[1] * fraction];
      expect(pointInPolygon(candidate, pixels)).toBe(false);

      const ann = { shape_type: IMAGE_POLYGON, shape_args: { points } };
      const anchor = labelAnchorPx(ann, W, H, inset)!;
      expect(anchor).toEqual(center);
      expect(pointInPolygon(anchor, pixels)).toBe(true);
    });

    it("insets the polygon anchor near its upper-left vertex", () => {
      const ann = {
        shape_type: IMAGE_POLYGON,
        shape_args: {
          points: [
            [0.3, 0.3],
            [0.5, 0.3],
            [0.5, 0.7],
            [0.3, 0.7],
          ],
        },
      };
      const center = labelAnchorPx(ann, W, H, 5)!;
      expect(center[0]).toBeCloseTo(300 + 5 * Math.SQRT1_2);
      expect(center[1]).toBeCloseTo(150 + 5 * Math.SQRT1_2);
    });

    it("anchors a line near its left endpoint", () => {
      const ann = {
        shape_type: IMAGE_LINE,
        shape_args: {
          points: [
            [0.8, 0.4],
            [0.3, 0.4],
          ],
        },
      };
      const center = labelAnchorPx(ann, W, H, 5)!;
      expect(center).toEqual([305, 200]);
    });

    it("returns null for a degenerate line", () => {
      expect(labelAnchorPx({ shape_type: IMAGE_LINE, shape_args: { points: [[0.1, 0.1]] } }, W, H, 5)).toBeNull();
    });
  });

  describe("excluded and unknown shapes", () => {
    it("returns null for masks", () => {
      expect(
        labelAnchorPx(
          {
            shape_type: IMAGE_MASK,
            shape_args: {
              points: [
                [0.1, 0.1],
                [0.5, 0.5],
              ],
            },
          },
          W,
          H,
          5,
        ),
      ).toBeNull();
    });

    it("returns null for an unrecognised shape type", () => {
      expect(
        labelAnchorPx({ shape_type: "idah-image:something-new", shape_args: { points: [[0.1, 0.1]] } }, W, H, 5),
      ).toBeNull();
    });

    it("returns null when there is no shape at all", () => {
      expect(labelAnchorPx({}, W, H, 5)).toBeNull();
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
    expect(annotationLabel({}, lookup)).toBeNull();
  });

  // REGRESSION: categoryValueToLabel(value) with one argument POPS the leaf
  // segment. Calling it without the replacement label silently truncates every
  // label to its parent path — "Vehicle / Commercial" instead of the full path.
  it("keeps the full path including the leaf segment", () => {
    const result = annotationLabel({ category: "vehicle/commercial/truck" }, lookup);
    expect(result).toEqual({
      text: "Vehicle / Commercial / Truck",
      segments: ["Vehicle", "Commercial", "Truck"],
      unresolved: false,
    });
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

  it("humanizes only the synthetic parent and preserves a lowercase label", () => {
    const category = { id: "check-cate/internal-new", label: "new" };
    const result = annotationLabel({ category: category.id }, (id) => (id === category.id ? category : null));

    expect(result).toEqual({
      text: "Check Cate / new",
      segments: ["Check Cate", "new"],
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
      text: "Vehicle / Compact car / hatchback",
      segments: ["Vehicle", "Compact car / hatchback"],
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
    const result = annotationLabel({ category: "vehicle/commercial/bus" }, lookup);
    expect(result).toEqual({
      text: "Vehicle / Commercial / Bus",
      segments: ["Vehicle", "Commercial", "Bus"],
      unresolved: true,
    });
  });

  it("flags an unknown single-segment category", () => {
    expect(annotationLabel({ category: "boat" }, lookup)).toEqual({
      text: "Boat",
      segments: ["Boat"],
      unresolved: true,
    });
  });
});

describe("isAnnotationLabelVisible", () => {
  it("always shows unresolved labels when category labels are disabled", () => {
    expect(isAnnotationLabelVisible({ text: "Missing", segments: ["Missing"], unresolved: true }, "never", false)).toBe(
      true,
    );
  });

  it("keeps resolved labels hidden when category labels are disabled", () => {
    expect(isAnnotationLabelVisible({ text: "Car", segments: ["Car"], unresolved: false }, "never", true)).toBe(false);
  });
});

describe("annotationHasErrors", () => {
  it("flags an unresolved category even before the sweep stores its issue", () => {
    expect(annotationHasErrors({}, true)).toBe(true);
  });

  it("is false for a resolved annotation without stored check fields", () => {
    expect(annotationHasErrors({}, false)).toBe(false);
    expect(annotationHasErrors({ label_config_has_errors: null, label_config_issues: null }, false)).toBe(false);
  });

  it("flags a stored error flag", () => {
    expect(annotationHasErrors({ label_config_has_errors: true }, false)).toBe(true);
  });

  // The reported bug: only an unresolved category surfaced on canvas, so a
  // missing required property (or any other error) was omitted.
  it("flags a stored error issue other than a missing label", () => {
    const issues = [{ code: "missing_required", severity: "error", path: "properties.color" }];
    expect(annotationHasErrors({ label_config_issues: issues }, false)).toBe(true);
  });

  it("does not flag warnings alone", () => {
    const issues = [{ code: "hidden_value", severity: "warning", path: "properties.color" }];
    expect(annotationHasErrors({ label_config_issues: issues }, false)).toBe(false);
  });
});

it("preserves configured names at every hierarchy level", () => {
  const segments = ["SUV", "iPhone", "T-shirt", "Person (VIP)", "new"];
  const label = annotationLabel({ category: "a/b/c/d/e" }, (id) => ({ id, label: segments[id.split("/").length - 1] }));
  expect(label?.segments).toEqual(segments);
  expect(label?.text).toBe(segments.join(" / "));
});

it("hides resolved labels outside hover but keeps unresolved warnings", () => {
  const label = { text: "Car", segments: ["Car"], unresolved: false };
  expect(isAnnotationLabelVisible(label, "hover", false)).toBe(false);
  expect(isAnnotationLabelVisible({ ...label, unresolved: true }, "hover", false)).toBe(true);
});

it("reuses polygon geometry across zoom and refreshes it after edits and media changes", () => {
  const points = box(0.2, 0.4, 0.6, 0.8);
  const shape_type = IMAGE_POLYGON;
  const ann = { shape_type, shape_args: { points } };
  const search = vi.spyOn(polylabel, "polygonVisualCenter");
  const at = prepareLabelAnchor(ann, W, H)!;
  expect(at(5)[0]).toBeGreaterThan(at(2)[0]);
  expect(at(0)).toEqual([200, 200]);
  expect(search).toHaveBeenCalledTimes(1);
  search.mockRestore();
  points[0][0] = 0.1;
  expect(prepareLabelAnchor(ann, W, H)!(0)).toEqual([100, 200]);
  expect(prepareLabelAnchor(ann, W * 2, H * 2)!(0)).toEqual([200, 400]);
});

// ---------------------------------------------------------------------------
// shape-translate.test.ts — Unit tests for positional shape translation
// ---------------------------------------------------------------------------
import { describe, it, expect } from "vitest";
import { IMAGE_BOUNDING_BOX, IMAGE_CIRCLE, IMAGE_ELLIPSE, IMAGE_MASK, IMAGE_POLYGON } from "$lib/types";
import { positionalPoints, translateShapeArgs } from "./shape-translate";

describe("positionalPoints", () => {
  it("returns every point for a bounding box", () => {
    const pts = positionalPoints(IMAGE_BOUNDING_BOX, {
      points: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
    });
    expect(pts).toHaveLength(4);
  });

  it("excludes ellipse radii (points[1])", () => {
    const pts = positionalPoints(IMAGE_ELLIPSE, {
      points: [
        [0.5, 0.5],
        [0.2, 0.1],
      ],
    });
    expect(pts).toEqual([[0.5, 0.5]]);
  });

  it("keeps the circle center", () => {
    const pts = positionalPoints(IMAGE_CIRCLE, { points: [[0.4, 0.6]], radius: 0.2 });
    expect(pts).toEqual([[0.4, 0.6]]);
  });

  it("returns an empty array when there are no points", () => {
    expect(positionalPoints(IMAGE_MASK, { points: [] })).toEqual([]);
    expect(positionalPoints(IMAGE_POLYGON, {})).toEqual([]);
    expect(positionalPoints(IMAGE_POLYGON, undefined)).toEqual([]);
  });
});

describe("translateShapeArgs", () => {
  it("translates every point of a polygon", () => {
    const shape = {
      points: [
        [0, 0],
        [0.5, 0],
        [0.25, 0.5],
      ],
    };
    expect(translateShapeArgs(IMAGE_POLYGON, shape, [0.125, -0.25])).toEqual({
      points: [
        [0.125, -0.25],
        [0.625, -0.25],
        [0.375, 0.25],
      ],
    });
  });

  it("keeps shape-specific fields (angle) untouched", () => {
    const shape = {
      points: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      angle: 0.75,
    };
    const moved = translateShapeArgs(IMAGE_BOUNDING_BOX, shape, [0.25, 0.5]);
    expect(moved.angle).toBe(0.75);
  });

  it("translates only the center of an ellipse and keeps its radii", () => {
    const moved = translateShapeArgs(
      IMAGE_ELLIPSE,
      {
        points: [
          [0.5, 0.5],
          [0.25, 0.125],
        ],
      },
      [0.125, 0.25],
    );
    expect(moved.points).toEqual([
      [0.625, 0.75],
      [0.25, 0.125],
    ]);
  });

  it("translates a circle center and keeps its radius", () => {
    const moved = translateShapeArgs(IMAGE_CIRCLE, { points: [[0.25, 0.5]], radius: 0.125 }, [0.125, 0.25]);
    expect(moved).toEqual({ points: [[0.375, 0.75]], radius: 0.125 });
  });

  it("returns the shape unchanged when there are no points", () => {
    const shape = { points: [] };
    expect(translateShapeArgs(IMAGE_MASK, shape, [0.125, 0.125])).toEqual({ points: [] });
  });
});

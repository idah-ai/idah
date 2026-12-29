// ---------------------------------------------------------------------------
// shape-translate.ts — Positional translation of image annotation shapes
//
// A (dx, dy) translation in normalized coordinates must move only the
// *positional* points of a shape. Circle and ellipse keep a radius in their
// shape_args that is NOT a coordinate:
//   - circle:  `radius` (scalar, scaled against min(width, height))
//   - ellipse: `points[1]` is `[rx, ry]`
// Adding the delta to those values corrupted the shape (radii translated as if
// they were a vertex), so both the paste translation and the copy centroid
// math go through the helpers here. Mirrors the circle/ellipse special cases
// in ShapesContainer's multi-drag commit.
// ---------------------------------------------------------------------------
import { IMAGE_ELLIPSE } from "$lib/types";
import type { Point } from "$lib/utils/math/point";

type ShapeArgs = Record<string, unknown>;

/** Raw `points` array of a shape, or an empty array. */
function rawPoints(shapeArgs: ShapeArgs | undefined): Point[] {
  const pts = (shapeArgs as { points?: unknown } | undefined)?.points;
  return Array.isArray(pts) ? (pts as Point[]) : [];
}

/**
 * The points that carry position (used for centroid / bounds math).
 * Ellipse: only its center (`points[1]` is the radius pair, not a position).
 * Circle, bbox, polygon, line: every point is positional.
 * Shapes without points (e.g. masks) return an empty array.
 */
export function positionalPoints(shapeType: string, shapeArgs: ShapeArgs | undefined): Point[] {
  const pts = rawPoints(shapeArgs);
  if (pts.length === 0) return [];
  if (shapeType === IMAGE_ELLIPSE) return pts.slice(0, 1);
  return pts;
}

/**
 * Return `shapeArgs` with every positional point translated by `delta`.
 * Radii (ellipse `points[1]`, circle `radius`) are left untouched.
 */
export function translateShapeArgs(shapeType: string, shapeArgs: ShapeArgs | undefined, delta: Point): ShapeArgs {
  const shape = shapeArgs ?? {};
  const pts = rawPoints(shape);
  if (pts.length === 0) return shape;

  let moved: Point[];
  if (shapeType === IMAGE_ELLIPSE) {
    // [center, [rx, ry]] — only the center moves.
    moved = [[pts[0][0] + delta[0], pts[0][1] + delta[1]]];
    if (pts.length > 1) moved.push(pts[1]);
  } else {
    moved = pts.map((p) => [p[0] + delta[0], p[1] + delta[1]] as Point);
  }

  return { ...shape, points: moved };
}

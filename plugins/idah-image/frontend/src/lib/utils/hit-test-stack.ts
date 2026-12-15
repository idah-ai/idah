// ---------------------------------------------------------------------------
// utils/hit-test-stack.ts — Detect all annotations under a cursor point
//
// Given a normalized cursor position and an array of visible annotations,
// returns an ordered list of annotation IDs whose shape contains the point.
// The list is ordered from topmost (last rendered) to bottommost (first rendered).
//
// This enables stack cycling through overlapping annotations.
// ---------------------------------------------------------------------------
import { pointInPolygon } from "$lib/components/App/Viewport/Shapes/Polygon/utils";
import { pointInCircle } from "$lib/components/App/Viewport/Shapes/Circle/utils";
import { pointInEllipse } from "$lib/components/App/Viewport/Shapes/Ellipse/utils";
import { hitTestLine } from "$lib/components/App/Viewport/Shapes/Line/utils";
import { rotatePointN } from "$lib/components/App/Viewport/Shapes/BoundingBox/utils";

import type { Point } from "$lib/utils/math/point";
import type { IAnnotationRecord } from "$idah/v2/types";
import type { IImageAnnotationShape } from "$lib/types";

import {
  IMAGE_BOUNDING_BOX,
  IMAGE_POLYGON,
  IMAGE_CIRCLE,
  IMAGE_ELLIPSE,
  IMAGE_LINE,
  IMAGE_MASK,
} from "$lib/types";

/** Hit-test radius for lines (in pixels) — generous so thin lines are easy to hit. */
const LINE_HIT_RADIUS_PX = 12;

/**
 * Resolve the outline points for a given shape, accounting for rotation.
 * Returns null if the shape has no renderable geometry.
 */
function getShapeTestPoints(
  shape: IImageAnnotationShape | undefined,
  shapeType: string | undefined,
  mediaWidth: number,
  mediaHeight: number,
): Point[] | null {
  if (!shape?.points?.length) return null;

  const points = shape.points as Point[];
  const angle = (shape.angle as number | undefined) ?? 0;

  let outline: Point[] | null = null;

  if (shapeType === IMAGE_BOUNDING_BOX || shapeType === IMAGE_POLYGON) {
    outline = points;
  } else if (shapeType === IMAGE_CIRCLE) {
    // Circle uses center + radius — we return center for the caller to handle specially
    outline = [points[0]];
  } else if (shapeType === IMAGE_ELLIPSE) {
    // Ellipse: points = [[cx, cy], [rx, ry]]
    outline = [points[0]];
  } else if (shapeType === IMAGE_LINE) {
    outline = points;
  } else {
    return null; // Unsupported shape type (mask, etc.)
  }

  if (!outline || outline.length === 0) return null;

  return outline;
}

/**
 * Check if a normalized cursor point is inside a given annotation's shape.
 */
function pointInAnnotation(
  cursor: Point,
  ann: IAnnotationRecord,
  mediaWidth: number,
  mediaHeight: number,
): boolean {
  const shape = (ann.shape_args ?? {}) as IImageAnnotationShape | undefined;
  if (!shape?.points?.length) return false;

  const shapeType = ann.shape_type ?? "";
  const w = mediaWidth;
  const h = mediaHeight;
  const points = shape.points as Point[];
  const angle = (shape.angle as number | undefined) ?? 0;
  const radius = shape.radius as number | undefined;

  if (shapeType === IMAGE_BOUNDING_BOX) {
    // BBox: 4 corner points, possibly rotated
    if (points.length < 4) return false;
    const testPts = angle !== 0
      ? points.map((p) => rotatePointN(p, centroidOf(points), angle, w, h))
      : points;
    return pointInPolygon(cursor, testPts);
  }

  if (shapeType === IMAGE_POLYGON) {
    if (points.length < 3) return false;
    return pointInPolygon(cursor, points);
  }

  if (shapeType === IMAGE_CIRCLE) {
    if (points.length < 1 || radius === undefined) return false;
    return pointInCircle(cursor, points[0], radius, w, h);
  }

  if (shapeType === IMAGE_ELLIPSE) {
    if (points.length < 2) return false;
    const [rx, ry] = points[1];
    return pointInEllipse(cursor, points[0], rx, ry, angle, w, h);
  }

  if (shapeType === IMAGE_LINE) {
    if (points.length < 2) return false;
    return hitTestLine(cursor, points, w, h, LINE_HIT_RADIUS_PX, 1);
  }

  // Masks and other types: not supported for hit-test stacking
  return false;
}

/** Compute the centroid of a set of points. */
function centroidOf(pts: Point[]): Point {
  if (pts.length === 0) return [0, 0];
  const sum = pts.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1]], [0, 0]);
  return [sum[0] / pts.length, sum[1] / pts.length];
}

/**
 * Given a normalized cursor and an array of visible annotations (ordered bottom-to-top
 * in render order), return the ordered list of annotation IDs under the cursor,
 * from topmost to bottommost.
 *
 * @param cursor          Normalized cursor position [0-1, 0-1]
 * @param visibleAnnotations  Annotations in render order (bottom-to-top, selected last)
 * @param mediaWidth      Media width in pixels
 * @param mediaHeight     Media height in pixels
 * @returns               Array of annotation IDs, topmost first
 */
export function hitTestStack(
  cursor: Point,
  visibleAnnotations: IAnnotationRecord[],
  mediaWidth: number,
  mediaHeight: number,
): string[] {
  if (mediaWidth <= 0 || mediaHeight <= 0) return [];
  if (visibleAnnotations.length === 0) return [];

  // Iterate in reverse order (topmost first) and collect all hits
  const stack: string[] = [];

  for (let i = visibleAnnotations.length - 1; i >= 0; i--) {
    const ann = visibleAnnotations[i];
    if (pointInAnnotation(cursor, ann, mediaWidth, mediaHeight)) {
      stack.push(ann.id);
    }
  }

  return stack;
}

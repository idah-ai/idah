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
import { hitTestLine, LINE_HIT_RADIUS_PX } from "$lib/components/App/Viewport/Shapes/Line/utils";
import { rotatePointN } from "$lib/components/App/Viewport/Shapes/BoundingBox/utils";

import type { Point } from "$lib/utils/math/point";
import { centroid } from "$lib/utils/math/point";
import type { IAnnotationRecord } from "$idah/v2/types";
import type { IImageAnnotationShape } from "$lib/types";

import {
  IMAGE_BOUNDING_BOX,
  IMAGE_POLYGON,
  IMAGE_CIRCLE,
  IMAGE_ELLIPSE,
  IMAGE_LINE,
} from "$lib/types";

/**
 * Check if a normalized cursor point is inside a given annotation's shape.
 */
function pointInAnnotation(
  cursor: Point,
  ann: IAnnotationRecord,
  mediaWidth: number,
  mediaHeight: number,
  viewportScale: number,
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
      ? points.map((p) => rotatePointN(p, centroid(points), angle, w, h))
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
    return hitTestLine(cursor, points, w, h, LINE_HIT_RADIUS_PX, viewportScale);
  }

  // Masks and other types: not supported for hit-test stacking
  return false;
}

/**
 * Given a normalized cursor and an array of visible annotations (in creation order,
 * bottom-to-top, whatever is selected), return the ordered list of annotation IDs
 * under the cursor, from topmost to bottommost.
 *
 * @param cursor          Normalized cursor position [0-1, 0-1]
 * @param visibleAnnotations  Annotations in creation order (earliest first)
 * @param mediaWidth      Media width in pixels
 * @param mediaHeight     Media height in pixels
 * @param viewportScale   Current zoom, so the line hit radius stays constant on screen
 * @returns               Array of annotation IDs, topmost first
 */
export function hitTestStack(
  cursor: Point,
  visibleAnnotations: IAnnotationRecord[],
  mediaWidth: number,
  mediaHeight: number,
  viewportScale: number,
): string[] {
  if (mediaWidth <= 0 || mediaHeight <= 0) return [];
  if (visibleAnnotations.length === 0) return [];

  // Iterate in reverse order (topmost first) and collect all hits
  const stack: string[] = [];

  for (let i = visibleAnnotations.length - 1; i >= 0; i--) {
    const ann = visibleAnnotations[i];
    if (pointInAnnotation(cursor, ann, mediaWidth, mediaHeight, viewportScale)) {
      stack.push(ann.id);
    }
  }

  return stack;
}

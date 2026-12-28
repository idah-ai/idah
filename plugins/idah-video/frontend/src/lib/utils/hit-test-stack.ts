// ---------------------------------------------------------------------------
// utils/hit-test-stack.ts — Detect all annotations under a cursor point
//
// Shapes move between keyframes, so they are tested with the geometry they have
// on the given frame. This enables stack cycling through overlapping annotations.
// ---------------------------------------------------------------------------
import type { IAnnotationRecord } from "$idah/v2/types";
import { rotatePointN } from "$lib/components/App/Viewport/Shapes/BoundingBox/utils";
import { pointInPolygon } from "$lib/components/App/Viewport/Shapes/Polygon/utils";
import { VIDEO_BOUNDING_BOX, VIDEO_POLYGON, type IVideoAnnotationShape } from "$lib/types";
import { getInterpolatedFrame } from "$lib/utils/interpolation";
import { centroid, type Point } from "$lib/utils/math/point";

function pointInAnnotation(cursor: Point, ann: IAnnotationRecord, frame: number, w: number, h: number): boolean {
  const type = ann.shape_type ?? "";
  if (type !== VIDEO_BOUNDING_BOX && type !== VIDEO_POLYGON) return false;

  const shape = ann.shape_args as IVideoAnnotationShape | undefined;
  const geometry = shape && getInterpolatedFrame(shape, frame, true, type);
  let points = geometry?.points ?? [];
  if (points.length < 3) return false;

  // Boxes store their unrotated corners; the angle is applied around the centre.
  const angle = geometry?.angle ?? 0;
  if (type === VIDEO_BOUNDING_BOX && angle !== 0) {
    const center = centroid(points);
    points = points.map((p) => rotatePointN(p, center, angle, w, h));
  }
  return pointInPolygon(cursor, points);
}

/**
 * Return the IDs of the annotations under the cursor on a frame, topmost first.
 *
 * @param cursor       Normalized cursor position [0-1, 0-1]
 * @param annotations  Annotations in creation order (earliest first), whatever is selected
 * @param frame        The displayed frame
 * @param mediaWidth   Media width in pixels
 * @param mediaHeight  Media height in pixels
 */
export function hitTestStack(
  cursor: Point,
  annotations: IAnnotationRecord[],
  frame: number,
  mediaWidth: number,
  mediaHeight: number,
): string[] {
  if (mediaWidth <= 0 || mediaHeight <= 0) return [];
  return annotations
    .filter((ann) => pointInAnnotation(cursor, ann, frame, mediaWidth, mediaHeight))
    .map((ann) => ann.id)
    .reverse();
}

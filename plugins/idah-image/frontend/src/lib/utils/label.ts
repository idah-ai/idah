// ---------------------------------------------------------------------------
// label.ts — Category label text and anchor geometry for on-canvas labels
//
// Sibling of color.ts, and deliberately shaped the same way: a pure function
// that takes an injected category lookup, plus a thin `resolve*` convenience
// wrapper that reads the driver config. Keeping the lookup injectable is what
// makes this testable — getDriver() throws when no driver is initialised.
// ---------------------------------------------------------------------------
import { getDriver } from "$lib/state/driver.svelte";
import type { LabelVisibility } from "$lib/state/ui.svelte";
import { IMAGE_BOUNDING_BOX, IMAGE_CIRCLE, IMAGE_ELLIPSE, IMAGE_LINE, IMAGE_POLYGON } from "$lib/types";
import { categoryForShape } from "$lib/utils/annotation";
import { humanize } from "$lib/utils/string";
import { centroid, rotatePoint, type Point } from "$lib/utils/math/point";
import { pointInPolygon } from "$lib/components/App/Viewport/Shapes/Polygon/utils";
import { polygonVisualCenter } from "$lib/utils/math/polylabel";

/** Minimal structural view of an annotation — avoids coupling to the full record type. */
type LabelAnnotation = {
  id?: string;
  category?: string;
  shape_type?: string;
  shape_args?: { points?: number[][]; angle?: number; radius?: number };
};

/** A resolved category label. `unresolved` means the id is not in the label config. */
export interface AnnotationLabel {
  text: string;
  segments: string[];
  unresolved: boolean;
}

/**
 * Decide whether an annotation label should be rendered.
 *
 * Unresolved labels are data errors and stay visible regardless of the user's
 * category-label visibility setting. Resolved labels use the normal visibility
 * decision supplied by the caller (always/hover/never plus interaction state).
 */
export function isAnnotationLabelVisible(
  label: AnnotationLabel,
  visibility: LabelVisibility,
  normalVisibility: boolean,
): boolean {
  return label.unresolved || (visibility !== "never" && normalVisibility);
}

/**
 * Resolve the label text for an annotation.
 *
 * Returns null when the annotation has no category at all — a floating
 * "Uncategorized" is noise on canvas. A category that IS set but missing from
 * the label config is a real data problem, so it returns the display path with
 * `unresolved: true` rather than being silently hidden.
 *
 * @param getCategory Looks up a category id in the label config.
 */
export function annotationLabel(
  annotation: LabelAnnotation,
  getCategory: (categoryId: string) => { id: string; label?: string | null } | null | undefined,
): AnnotationLabel | null {
  const raw = annotation?.category;
  if (!raw) return null;

  const category = getCategory(raw);

  const parts = (category?.id ?? raw).split("/");
  let path = "";
  const segments = parts.map((part, index) => {
    path = index === 0 ? part : `${path}/${part}`;
    const level = index === parts.length - 1 ? category : getCategory(path);
    return humanize(level?.label || part);
  });

  return { text: segments.join(" / "), segments, unresolved: !category };
}

/** Convenience wrapper resolving the category against the driver's label config. */
export function resolveAnnotationLabel(annotation: LabelAnnotation): AnnotationLabel | null {
  return annotationLabel(annotation, (categoryId) =>
    categoryForShape(getDriver().config, annotation.shape_type ?? "", categoryId),
  );
}

/** Inset top-left label anchor in media pixels. */
export function labelAnchorPx(annotation: LabelAnnotation, w: number, h: number, inset: number): Point | null {
  const shape = annotation.shape_args;
  const points = (shape?.points ?? []).map(([x, y]): Point => [x * w, y * h]);

  switch (annotation.shape_type) {
    case IMAGE_BOUNDING_BOX:
      return boxAnchor(points, shape?.angle ?? 0, inset);

    case IMAGE_ELLIPSE: {
      if (points.length < 2) return null;
      const [center, [rx, ry]] = points;
      const anchor: Point = [
        center[0] - Math.max(0, rx - inset) * Math.SQRT1_2,
        center[1] - Math.max(0, ry - inset) * Math.SQRT1_2,
      ];
      return rotatePoint(anchor, center, shape?.angle ?? 0);
    }

    case IMAGE_CIRCLE: {
      if (!points.length) return null;
      const [x, y] = points[0];
      const radius = (shape?.radius ?? 0.1) * Math.min(w, h);
      const offset = Math.max(0, radius - inset) * Math.SQRT1_2;
      return [x - offset, y - offset];
    }

    case IMAGE_POLYGON:
      return polygonAnchor(points, inset);

    case IMAGE_LINE:
      // A line has no interior. Keep its label attached to the upper-left end.
      return points.length < 2 ? null : towardCenter(topLeft(points), centroid(points), inset);

    default:
      return null;
  }
}

function boxAnchor(points: Point[], angle: number, inset: number): Point | null {
  if (points.length < 4) return null;
  const center = centroid(points);
  const x = Math.min(...points.map(([x]) => x));
  const y = Math.min(...points.map(([, y]) => y));
  return rotatePoint([Math.min(x + inset, center[0]), Math.min(y + inset, center[1])], center, angle);
}

function topLeft(points: Point[]): Point {
  return points.reduce((best, point) => (point[0] + point[1] < best[0] + best[1] ? point : best));
}

function towardCenter([x, y]: Point, [cx, cy]: Point, inset: number): Point {
  const distance = Math.hypot(cx - x, cy - y);
  const fraction = distance ? Math.min(1, inset / distance) : 0;
  return [x + (cx - x) * fraction, y + (cy - y) * fraction];
}

function polygonAnchor(points: Point[], inset: number): Point | null {
  if (points.length < 2) return null;
  const center = polygonVisualCenter(points);
  const anchor = towardCenter(topLeft(points), center, inset);
  // A concave outline can put the inset point outside the polygon.
  return pointInPolygon(anchor, points) ? anchor : center;
}

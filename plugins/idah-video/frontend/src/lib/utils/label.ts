// ---------------------------------------------------------------------------
// label.ts — Category label text and anchor geometry for on-canvas labels
//
// Sibling of color.ts, and deliberately shaped the same way: a pure function
// that takes an injected category lookup, plus a thin `resolve*` convenience
// wrapper that reads the driver config. Keeping the lookup injectable is what
// makes this testable — getDriver() throws when no driver is initialised.
//
// NOTE: Keep this file in sync with plugins/idah-image/frontend/src/lib/utils/label.ts.
// The video variant differs in one way: geometry is per-frame, so the anchor is
// resolved through getInterpolatedFrame() rather than read off shape.points.
// ---------------------------------------------------------------------------
import type { IAnnotationMetadata } from "$idah/v2/types";
import { getDriver } from "$lib/state/driver.svelte";
import type { LabelVisibility } from "$lib/state/ui.svelte";
import { VIDEO_BOUNDING_BOX, VIDEO_POLYGON, type IVideoAnnotationShape } from "$lib/types";
import { getInterpolatedFrame } from "$lib/utils/interpolation";
import { categoryForShape } from "$lib/utils/annotation";
import { humanize } from "$lib/utils/string";
import { centroid, rotatePoint, type Point } from "$lib/utils/math/point";
import { pointInPolygon } from "$lib/components/App/Viewport/Shapes/Polygon/utils";
import { polygonVisualCenter } from "$lib/utils/math/polylabel";

/** Minimal structural view of an annotation — avoids coupling to the full record type. */
type LabelAnnotation = {
  metadata?: IAnnotationMetadata;
  id?: string;
  category?: string;
  shape_type?: string;
};

export function annotationReference(annotation: LabelAnnotation, label = annotation.category ?? ""): string {
  const number = annotation.metadata?.display_numbers?.[annotation.category ?? ""];
  return number === undefined ? label : `${label}-${number}`;
}

export function trackReference(annotation: LabelAnnotation, label = annotation.category ?? ""): string {
  const meta = annotation.metadata;
  const groupNumber = meta?.display_group_numbers?.[annotation.category ?? ""];
  return groupNumber !== undefined ? `${label}-Group-${groupNumber}` : annotationReference(annotation, label);
}

/** A resolved category label. `unresolved` means the id is not in the label config. */
export interface AnnotationLabel {
  text: string;
  segments: string[];
  unresolved: boolean;
}

/** Wrap each level separately so the separator stays on its parent's last line. */
export function buildLabelLines(segments: string[], wrap: (segment: string) => string[]) {
  return segments.flatMap((segment, level) => {
    const isParent = level < segments.length - 1;
    const lines = wrap(segment);
    return lines.map((text, i) => ({
      text: isParent && i === lines.length - 1 ? `${text} /` : text,
      isParent,
    }));
  });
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

  // Build the label path level by level (main's resolution), then append the
  // annotation's human-readable display number onto the LEAF segment so the
  // reference (e.g. "Car-3") renders on canvas, in lists, and in details —
  // the canvas label is drawn from `segments`, not `text`.
  const parts = (category?.id ?? raw).split("/");
  let path = "";
  const segments = parts.map((part, index) => {
    path = index === 0 ? part : `${path}/${part}`;
    const isLeaf = index === parts.length - 1;
    const level = isLeaf ? category : getCategory(path);
    const text = level?.label || humanize(part);
    return isLeaf ? annotationReference(annotation, text) : text;
  });

  return { text: segments.join(" / "), segments, unresolved: !category };
}

/** Convenience wrapper resolving the category against the driver's label config. */
export function resolveAnnotationLabel(annotation: LabelAnnotation): AnnotationLabel | null {
  return annotationLabel(annotation, (categoryId) =>
    categoryForShape(getDriver().config, annotation.shape_type ?? "", categoryId),
  );
}

/** Capture media geometry once. Only the screen-space inset changes on zoom. */
export function prepareLabelAnchor(
  annotation: { shape_args?: unknown; shape_type?: string },
  w: number,
  h: number,
  frame: number,
): ((inset: number) => Point) | null {
  const shape = annotation.shape_args as IVideoAnnotationShape | undefined;
  if (!shape) return null;

  const frameData = getInterpolatedFrame(shape, frame, true, annotation.shape_type ?? "");
  const points = (frameData?.points ?? []).map(([x, y]): Point => [x * w, y * h]);

  switch (annotation.shape_type) {
    case VIDEO_BOUNDING_BOX:
      return boxAnchor(points, frameData?.angle ?? 0);

    case VIDEO_POLYGON:
      return polygonAnchor(points);

    default:
      return null;
  }
}

function boxAnchor(points: Point[], angle: number): ((inset: number) => Point) | null {
  if (points.length < 4) return null;
  const center = centroid(points);
  const corners = points.map((point) => rotatePoint(point, center, angle));
  const corner = points[corners.indexOf(topLeft(corners))];
  // Inset along the two local edges, clamping each at the centre for tiny boxes.
  const dx = center[0] - corner[0];
  const dy = center[1] - corner[1];
  return (inset) =>
    rotatePoint(
      [
        corner[0] + Math.sign(dx) * Math.min(inset, Math.abs(dx)),
        corner[1] + Math.sign(dy) * Math.min(inset, Math.abs(dy)),
      ],
      center,
      angle,
    );
}

function topLeft(points: Point[]): Point {
  return points.reduce((best, point) => {
    const delta = point[0] + point[1] - (best[0] + best[1]);
    // At 45 degrees prefer the left end of the diagonal for horizontal text.
    return (Math.abs(delta) < 1e-8 ? point[0] < best[0] : delta < 0) ? point : best;
  });
}

function towardCenter([x, y]: Point, [cx, cy]: Point, inset: number): Point {
  const distance = Math.hypot(cx - x, cy - y);
  const fraction = distance ? Math.min(1, inset / distance) : 0;
  return [x + (cx - x) * fraction, y + (cy - y) * fraction];
}

function polygonAnchor(points: Point[]): ((inset: number) => Point) | null {
  if (points.length < 2) return null;
  const center = polygonVisualCenter(points);
  const start = topLeft(points);
  return (inset) => {
    const anchor = towardCenter(start, center, inset);
    // A concave outline can put the inset point outside the polygon.
    return pointInPolygon(anchor, points) ? anchor : center;
  };
}

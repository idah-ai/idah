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

/** Minimal structural view of an annotation's stored label-config check fields. */
type CheckedAnnotation = {
  label_config_has_errors?: boolean | null;
  label_config_issues?: { severity?: string }[] | null;
};

/**
 * Whether an annotation should show the on-canvas error indicator.
 *
 * `unresolved` is the client-side "category not in the config" check, which
 * flags an orphan before the sweep has stored its issue. The stored fields
 * cover every other code (missing required, out of range, wrong type, ...), so
 * the indicator is not limited to a missing label.
 */
export function annotationHasErrors(annotation: CheckedAnnotation, unresolved: boolean): boolean {
  if (unresolved) return true;
  if (annotation.label_config_has_errors === true) return true;
  return (annotation.label_config_issues ?? []).some((issue) => issue.severity === "error");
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
    return level?.label || humanize(part);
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
  annotation: LabelAnnotation,
  w: number,
  h: number,
): ((inset: number) => Point) | null {
  const shape = annotation.shape_args;
  const points = (shape?.points ?? []).map(([x, y]): Point => [x * w, y * h]);

  switch (annotation.shape_type) {
    case IMAGE_BOUNDING_BOX:
      return boxAnchor(points, shape?.angle ?? 0);

    case IMAGE_ELLIPSE: {
      if (points.length < 2) return null;
      const [center, [rx, ry]] = points;
      const angle = shape?.angle ?? 0;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return (inset) => {
        const a = rx - inset;
        const b = ry - inset;
        if (a <= 0 || b <= 0) return center;
        // Aim toward the screen-space upper left of the inset ellipse's bounds.
        // Intersect that ray with the ellipse in its unrotated coordinates.
        const dx = Math.hypot(a * cos, b * sin);
        const dy = Math.hypot(a * sin, b * cos);
        const scale = Math.hypot((dx * cos + dy * sin) / a, (dy * cos - dx * sin) / b);
        return [center[0] - dx / scale, center[1] - dy / scale];
      };
    }

    case IMAGE_CIRCLE: {
      if (!points.length) return null;
      const [x, y] = points[0];
      const radius = (shape?.radius ?? 0.1) * Math.min(w, h);
      return (inset) => {
        const offset = Math.max(0, radius - inset) * Math.SQRT1_2;
        return [x - offset, y - offset];
      };
    }

    case IMAGE_POLYGON:
      return polygonAnchor(points);

    case IMAGE_LINE: {
      // A line has no interior. Keep its label attached to the upper-left end.
      if (points.length < 2) return null;
      const start = topLeft(points);
      const center = centroid(points);
      return (inset) => towardCenter(start, center, inset);
    }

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

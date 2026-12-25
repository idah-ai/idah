// ---------------------------------------------------------------------------
// _keyframe_edit.ts — Shared keyframe-insert logic for moving/resizing a shape.
//
// Both keyframe.add (single drag) and selection.batch-move (multi drag) insert
// or replace a keyframe at the edited frame and recompute the shape's range.
//
// Option B for annotation extension (CU-1an0rtjpwav): when the segment AFTER
// the edited frame is a flat/static tail — every later keyframe holds the same
// geometry as the keyframe at or before the edit, which is exactly what drawing
// an extended annotation produces (a duplicate endpoint keyframe) — the tail is
// carried to the new geometry. The moved box then holds its new position to the
// end of the track instead of interpolating back to the original endpoint.
//
// A genuine interpolation (distinct keyframes, e.g. frame 1 and frame 300) has
// no flat tail, so it is left untouched and keeps interpolating. This stays out
// of getInterpolatedFrame so the Ruby export port and its parity fixtures are
// unaffected.
// ---------------------------------------------------------------------------
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

const EPSILON = 1e-6;

function samePoints(a?: [number, number][], b?: [number, number][]): boolean {
  if (!a || !b || a.length === 0 || a.length !== b.length) return false;
  return a.every((p, i) => Math.abs(p[0] - b[i][0]) < EPSILON && Math.abs(p[1] - b[i][1]) < EPSILON);
}

/**
 * Build the updated keyframe list and range for inserting `selection` into
 * `shape`. Applies the Option B flat-tail carry described above.
 */
export function buildKeyframeEdit(
  shape: IVideoAnnotationShape,
  selection: IVideoFrameSelection,
): { frames: IVideoFrameSelection[]; start: number; end: number } {
  const prior = [...((shape.frames as IVideoFrameSelection[]) ?? [])];

  // The stored keyframe at or just before the edited frame anchors the tail.
  const anchor = prior.filter((f) => f.frame <= selection.frame).sort((a, b) => b.frame - a.frame)[0];
  const trailing = prior.filter((f) => f.frame > selection.frame);
  const flatTail =
    !!anchor?.points?.length && trailing.length > 0 && trailing.every((f) => samePoints(f.points, anchor.points));

  const frames = prior.map((f) =>
    flatTail && f.frame > selection.frame
      ? { ...f, points: selection.points.map(([x, y]) => [x, y] as [number, number]), angle: selection.angle }
      : f,
  );

  const existing = frames.findIndex((f) => f.frame === selection.frame);
  if (existing >= 0) frames[existing] = selection;
  else frames.push(selection);
  frames.sort((a, b) => a.frame - b.frame);

  const start = frames.reduce((m, f) => Math.min(m, f.frame), Infinity);
  const end = frames.reduce((m, f) => Math.max(m, f.frame), -Infinity);
  return { frames, start, end };
}

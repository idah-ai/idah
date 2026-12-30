// ---------------------------------------------------------------------------
// Temporary last keyframes (annotation extension, CU-1an0rtjpwav).
//
// Creating an annotation with a duration stores an end keyframe that follows the
// edits made before it, until the annotator edits the end keyframe itself. The
// mark is kept in this browser's localStorage only, never on the annotation.
// ---------------------------------------------------------------------------
import { SvelteMap } from "svelte/reactivity";
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

export const STORAGE_KEY = "idah-video:temporary-keyframes";
export const MAX_MARKS = 500;

/** annotation id -> frame of its temporary keyframe, least recently set first */
const marks = new SvelteMap<string, number>(readStoredMarks());

function readStoredMarks(): [string, number][] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(stored)) return [];
    return stored.filter((mark) => typeof mark?.[0] === "string" && typeof mark?.[1] === "number");
  } catch {
    return [];
  }
}

/** Re-reads storage first, so marks made in another tab are kept. */
function store(id: string, frame: number | undefined): void {
  const others = readStoredMarks().filter(([other]) => other !== id);
  if (frame !== undefined) others.push([id, frame]);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(others.slice(-MAX_MARKS)));
  } catch (error) {
    console.warn("Could not save temporary keyframes in this browser", error);
  }
}

function sameGeometry(a: IVideoFrameSelection, b: IVideoFrameSelection): boolean {
  if ((a.angle ?? 0) !== (b.angle ?? 0) || a.points?.length !== b.points?.length) return false;
  return !!a.points?.every((point, i) => point[0] === b.points[i][0] && point[1] === b.points[i][1]);
}

export const temporaryKeyframes = {
  get: (id: string): number | undefined => marks.get(id),

  set(id: string, frame: number | undefined): void {
    marks.delete(id);
    if (frame !== undefined) marks.set(id, frame);
    if (marks.size > MAX_MARKS) marks.delete(marks.keys().next().value!);
    store(id, frame);
  },

  clear(): void {
    marks.clear();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage is unavailable, so there is nothing to remove.
    }
  },

  /**
   * The frame of the annotation's temporary keyframe, if it still is one: the
   * track's last keyframe, holding the same geometry as the keyframe before it.
   * Checking the data means undo, split or "set as last frame" need no upkeep.
   */
  frameOf(annotation: { id: string; shape_args: unknown }): number | undefined {
    const frame = marks.get(annotation.id);
    if (frame === undefined) return undefined;
    const { frames, end } = annotation.shape_args as IVideoAnnotationShape;
    const last = frames?.at(-1);
    const previous = frames?.at(-2);
    if (!last || !previous || last.frame !== frame || end !== frame) return undefined;
    return sameGeometry(previous, last) ? frame : undefined;
  },
};

/** Give the temporary keyframe the geometry of the keyframe before it. */
export function followTemporaryEnd(
  frames: IVideoFrameSelection[],
  temporaryFrame: number | undefined,
): IVideoFrameSelection[] {
  const previous = frames.at(-2);
  if (!previous || frames.at(-1)?.frame !== temporaryFrame) return frames;
  const points = previous.points.map(([x, y]) => [x, y] as [number, number]);
  return [...frames.slice(0, -1), { ...previous, frame: temporaryFrame!, points }];
}

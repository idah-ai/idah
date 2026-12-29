// ---------------------------------------------------------------------------
// placement.svelte.ts — Ghost placement state for copy/paste
//
// Ctrl+C copies the selection AND arms a "ghost" of it that follows the mouse
// pointer. A left-click commits the copy at the pointer through the existing
// selection.paste command; Escape cancels. Nothing is created before the
// click, so the user can aim the copy before placing it.
//
// Video preview: the ghost shows each entry's geometry interpolated at the
// clipboard's copyFrame — that is exactly the geometry paste lands at the
// playhead (paste shifts keyframes by pasteFrame − copyFrame, and translates
// spatially by cursor − centroid). Entries with no geometry at copyFrame
// (non-anchor group segments, idah-video:frame tags) are skipped silently.
// ---------------------------------------------------------------------------
import type { IIdahDriverV2 } from "$idah/v2/types";
import { clipboard } from "$lib/state/clipboard.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import { getDriver } from "$lib/state/driver.svelte";
import { getInterpolatedFrame } from "$lib/utils/interpolation";
import type { IVideoAnnotationShape } from "$lib/types";
import type { Point } from "$lib/utils/math/point";

/** Minimal shape of a clipboard entry needed to build the preview. */
interface IGhostSource {
  shape_type: string;
  shape_args: Record<string, unknown>;
  category?: string;
  properties?: Record<string, unknown>;
}

/** Preview record rendered by AnnotationGeometry (never persisted). */
export interface IGhostAnnotation {
  id: string;
  shape_type: string;
  shape_args: Record<string, unknown>;
  category?: string;
  properties?: Record<string, unknown>;
}

/** Translation that puts the clipboard selection's centroid under the pointer. */
export function computePlacementDelta(cursor: Point, centroid: Point): Point {
  return [cursor[0] - centroid[0], cursor[1] - centroid[1]];
}

/**
 * Build the preview annotations for `frame` (the frame the ghost is drawn on).
 *
 * Each ghost is a single-keyframe shape holding the entry's copyFrame geometry
 * translated by `delta`, so the renderer — which interpolates at the displayed
 * frame — shows the anchor geometry no matter where the playhead is.
 */
export function buildGhostRecords(
  entries: ReadonlyArray<IGhostSource>,
  delta: Point,
  copyFrame: number,
  frame: number,
): IGhostAnnotation[] {
  const ghosts: IGhostAnnotation[] = [];

  entries.forEach((entry, i) => {
    const shape = entry.shape_args as IVideoAnnotationShape | undefined;
    if (!shape?.frames?.length) return; // per-frame tags carry no geometry

    const interpolated = getInterpolatedFrame(shape, copyFrame, true, entry.shape_type);
    const pts = interpolated?.points;
    if (!pts?.length) return; // no geometry at copyFrame (non-anchor group segment)

    ghosts.push({
      id: `placement-ghost-${i}`,
      shape_type: entry.shape_type,
      shape_args: {
        start: frame,
        end: frame,
        frames: [
          {
            frame,
            angle: interpolated!.angle ?? 0,
            points: pts.map((p) => [p[0] + delta[0], p[1] + delta[1]] as Point),
          },
        ],
      },
      category: entry.category,
      properties: entry.properties,
    });
  });

  return ghosts;
}

// ── Internal state ──────────────────────────────────────────────────────
let _armed = $state(false);
let _driver: IIdahDriverV2 | null = null;
let _unsubscribers: Array<() => void> = [];

/** Read the top entry of one of the command stacks (identity, not value). */
function stackTop(driver: IIdahDriverV2, kind: "undo" | "redo"): unknown {
  try {
    return driver.command.history(1)[kind][0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Subscribe to the two signals that invalidate an armed ghost. Attached lazily
 * on the first arm() so importing this module never touches the driver.
 *
 * - Mode change (tool switch, review/note): placement only lives in editor mode.
 * - Undo/redo (or any other undoable action): the state moved underneath us.
 *   Arming pushes nothing onto the stack, so the copy call's own stack
 *   notification leaves both tops identical and the ghost stays armed.
 */
function attachHooks(): void {
  let driver: IIdahDriverV2;
  try {
    driver = getDriver();
  } catch {
    return; // no driver yet (unit tests) — the ghost still works without hooks
  }
  if (_driver === driver) return;
  detachHooks();
  _driver = driver;

  if (typeof driver.onModeChange === "function") {
    const off = driver.onModeChange(() => placement.cancel());
    if (typeof off === "function") _unsubscribers.push(off);
  }

  let lastUndo = stackTop(driver, "undo");
  let lastRedo = stackTop(driver, "redo");
  if (typeof driver.command.onStackChange === "function") {
    const off = driver.command.onStackChange(() => {
      const undo = stackTop(driver, "undo");
      const redo = stackTop(driver, "redo");
      const changed = undo !== lastUndo || redo !== lastRedo;
      lastUndo = undo;
      lastRedo = redo;
      if (changed) placement.cancel();
    });
    if (typeof off === "function") _unsubscribers.push(off);
  }
}

function detachHooks(): void {
  for (const off of _unsubscribers) {
    try {
      off();
    } catch {
      /* ignore */
    }
  }
  _unsubscribers = [];
  _driver = null;
}

// ── Public API ──────────────────────────────────────────────────────────
export const placement = {
  /** True while a ghost is armed and the clipboard still holds data. */
  get isActive(): boolean {
    return _armed && clipboard.hasData;
  },

  /** Translation from the clipboard selection's centroid to the pointer. */
  get delta(): Point {
    return computePlacementDelta(viewport.cursor, clipboard.centroid);
  },

  /** Preview records for the ghost at the current pointer position. */
  get ghostRecords(): IGhostAnnotation[] {
    if (!placement.isActive) return [];
    return buildGhostRecords(
      clipboard.annotations ?? [],
      placement.delta,
      clipboard.copyFrame,
      viewport.video.displayedFrame.value,
    );
  },

  /** Arm the ghost from the clipboard (no-op when the clipboard is empty). */
  arm(): void {
    if (!clipboard.hasData) return;
    _armed = true;
    attachHooks();
  },

  /** Leave placement. The clipboard is kept, so copying again re-arms. */
  cancel(): void {
    _armed = false;
  },

  /** Cancel and drop the driver subscriptions (entry teardown). */
  reset(): void {
    _armed = false;
    detachHooks();
  },
};

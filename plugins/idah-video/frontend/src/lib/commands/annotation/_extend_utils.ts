// ---------------------------------------------------------------------------
// _extend_utils.ts — Shared utilities for extend_next / extend_prev commands
// ---------------------------------------------------------------------------
import { data } from "$lib/state/data.svelte";
import { selection } from "$lib/state/selection.svelte";
import { nearestKeyframe } from "$lib/utils/interpolation";

// A track can end after its last keyframe, so read the range off the shape.
function startOf(a: any): number {
  return a.shape_args.start ?? a.shape_args.frames?.[0]?.frame ?? Infinity;
}

function endOf(a: any): number {
  return a.shape_args.end ?? a.shape_args.frames?.at(-1)?.frame ?? -1;
}

// ── Direction-specific finders ──────────────────────────────────────────

function findNext(group: any[], frame: number) {
  return group.filter((a) => startOf(a) > frame).sort((a, b) => startOf(a) - startOf(b))[0];
}

function findPrev(group: any[], frame: number) {
  return group.filter((a) => endOf(a) < frame).sort((a, b) => endOf(b) - endOf(a))[0];
}

// ── Overlap protection ─────────────────────────────────────────────────

function capNext(group: any[], target: { id: string; shape_args: any }, frame: number) {
  const prev = findPrev(
    group.filter((a) => a.id !== target.id),
    frame,
  );
  if (!prev) return frame;
  return frame <= endOf(prev) ? endOf(prev) + 1 : frame;
}

function capPrev(group: any[], target: { id: string; shape_args: any }, frame: number) {
  const next = findNext(
    group.filter((a) => a.id !== target.id),
    frame,
  );
  if (!next) return frame;
  return frame >= startOf(next) ? startOf(next) - 1 : frame;
}

// ── Config ──────────────────────────────────────────────────────────────

export interface ExtendConfig {
  direction: "next" | "prev";
  findTarget: typeof findNext;
  capFrame: typeof capNext;
  /** Return true when the group should be SKIPPED (nothing to extend). */
  batchGuard: (group: any[], frame: number) => boolean;
}

export const EXTEND_NEXT_CONFIG: ExtendConfig = {
  direction: "next",
  findTarget: findNext,
  capFrame: capNext,
  batchGuard: (group, frame) => frame > Math.max(-1, ...group.map(endOf)),
};

export const EXTEND_PREV_CONFIG: ExtendConfig = {
  direction: "prev",
  findTarget: findPrev,
  capFrame: capPrev,
  batchGuard: (group, frame) => frame < Math.min(...group.map(startOf)),
};

// ── Shared helpers ──────────────────────────────────────────────────────

/** Check if any annotation in the group already covers `frame`. */
function hasCovering(group: any[], frame: number): boolean {
  return group.some((a) => startOf(a) <= frame && endOf(a) >= frame);
}

/** Resolve selected annotations + annotations in selected groups. */
export function resolveTargets(): any[] {
  const all = data.annotations?.items ?? [];
  const selectedIds = new Set<string>(selection.selectedAnnotationIds);
  const selectedGids = new Set<string>(selection.selectedGroupIds);

  if (selectedIds.size === 0 && selectedGids.size === 0) {
    const sel = selection.value;
    if (!sel) return [];
    if (sel.type === "group") selectedGids.add(sel.groupId);
    else if (sel.type === "annotation") selectedIds.add(sel.annotation.id);
    else return [];
  }

  const targets: any[] = [];
  for (const ann of all) {
    const gid = (ann.metadata as any)?.group_id ?? ann.id;
    if (selectedIds.has(ann.id) || selectedGids.has(gid)) {
      targets.push(ann);
    }
  }
  return targets;
}

/** Extend a single group — returns planned change for do/undo, or null if no-op. */
export function planExtendSingleGroup(
  groupAnnotations: any[],
  frame: number,
  config: ExtendConfig,
): { annotationId: string; snapshot: any; updated: any } | null {
  const target = config.findTarget(groupAnnotations, frame);
  if (!target) return null;
  const cappedFrame = config.capFrame(groupAnnotations, target, frame);
  const nearest = nearestKeyframe(target.shape_args, cappedFrame);
  if (!nearest) return null;

  const existingFrames = [...((target.shape_args.frames as any[]) ?? [])];
  const existingIdx = existingFrames.findIndex((f: any) => f.frame === cappedFrame);
  if (existingIdx >= 0) existingFrames[existingIdx] = { frame: cappedFrame, ...nearest };
  else existingFrames.push({ frame: cappedFrame, ...nearest });
  existingFrames.sort((a: any, b: any) => a.frame - b.frame);

  const min = Math.min(startOf(target), cappedFrame);
  const max = Math.max(endOf(target), cappedFrame);

  const snapshot = {
    ...target,
    shape_args: { ...target.shape_args, frames: [...((target.shape_args.frames as any[]) ?? [])] },
  };

  const updated = {
    ...target,
    shape_args: { ...target.shape_args, start: min, end: max, frames: existingFrames },
  };

  return { annotationId: target.id, snapshot, updated };
}

/** Batch-extend all groups — returns array of planned changes for do/undo. */
export function planBatchExtendGroups(
  targets: any[],
  frame: number,
  config: ExtendConfig,
): { annotationId: string; snapshot: any; updated: any }[] {
  const groups = new Map<string, any[]>();
  for (const t of targets) {
    const gid = (t.metadata as any)?.group_id ?? t.id;
    const g = groups.get(gid);
    if (g) g.push(t); else groups.set(gid, [t]);
  }

  const results: { annotationId: string; snapshot: any; updated: any }[] = [];

  for (const [, groupAnnotations] of groups) {
    if (hasCovering(groupAnnotations, frame)) continue;
    if (config.batchGuard(groupAnnotations, frame)) continue;

    const result = planExtendSingleGroup(groupAnnotations, frame, config);
    if (result) results.push(result);
  }

  return results;
}
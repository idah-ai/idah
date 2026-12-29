import type { IIdahDriverV2 } from "$idah/v2/types";
import { data, type AnnotationItem } from "$lib/state/data.svelte";
import { selection } from "$lib/state/selection.svelte";
import { annotation } from "$lib/state/annotation.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import { isEditable } from "$lib/state/editor.svelte";
import { getAnnotationGroupId, NON_DRAWABLE_SHAPE_TYPES, type IVideoAnnotationShape } from "$lib/types";
import { getInterpolatedFrame } from "$lib/utils/interpolation";
import { showConfirmDeleteAnnotationsDialog } from "$lib/components/App/ConfirmDialog/confirm-delete";
import { showToast } from "$lib/components/ui/Toast/index.svelte";
import { noopAction } from "..";

export const command = {
  name: "idah-video:annotation.delete-after",
  group: "Annotation",
  modes: ["editor"],
  shortcut: "Shift+Backspace",
  shortDescription: "Set as last frame",
  longDescription: "Delete everything after the current frame on the selected annotation tracks",
};

function targetsAfter(frame: number, trackIds: ReadonlySet<string>): AnnotationItem[] {
  if (!Number.isSafeInteger(frame) || frame < 0 || trackIds.size === 0) return [];
  return (data.annotations?.items ?? []).filter((record) =>
    !NON_DRAWABLE_SHAPE_TYPES.has(record.shape_type) &&
    trackIds.has(getAnnotationGroupId(record)) &&
    (record.shape_args as IVideoAnnotationShape).end > frame,
  );
}

export function canDeleteAfter(frame: number): boolean {
  if (!isEditable() || viewport.isReviewWorkspace) return false;
  const targets = targetsAfter(frame, selection.selectedTrackIds);
  return targets.length > 0 && !targets.some((record) => annotation.isLocked(record));
}

interface Change {
  original: AnnotationItem;
  /** Missing for a segment lying entirely after the cutoff. */
  updated?: AnnotationItem;
}

function planChange(record: AnnotationItem, frame: number): Change | undefined {
  const shape = record.shape_args as IVideoAnnotationShape;
  const frames = (shape.frames ?? []).map((keyframe) => ({
    ...keyframe,
    points: keyframe.points.map(([x, y]): [number, number] => [x, y]),
  }));
  const original = { ...record, shape_args: { ...shape, frames } };
  if (shape.start > frame) return { original };

  const retained = frames.filter((keyframe) => keyframe.frame <= frame);
  // Pin the cutoff only when it falls between two keyframes; otherwise the
  // shape already holds its last keyframe there.
  if (retained.length < frames.length && !retained.some((keyframe) => keyframe.frame === frame)) {
    const cutoff = getInterpolatedFrame(shape, frame, true, record.shape_type);
    if (!cutoff?.points?.length) return undefined;
    retained.push({ frame, angle: cutoff.angle, points: cutoff.points });
  }

  return {
    original,
    updated: { ...original, shape_args: { ...shape, end: frame, frames: retained } },
  };
}

interface DeleteAfterOptions {
  frame?: number;
  trackIds?: string[];
  skipConfirm?: boolean;
}

export function register(driver: IIdahDriverV2): void {
  let confirmActive = false;

  driver.command.register({
    ...command,
    activeWhen: () => canDeleteAfter(viewport.video.currentFrame.value),
    callback: (opts?: Record<string, unknown>) => {
      const store = data.annotations;
      if (!store || !isEditable() || viewport.isReviewWorkspace) return noopAction(command);

      const props = (opts ?? {}) as DeleteAfterOptions;
      const frame = props.frame ?? viewport.video.currentFrame.value;
      const trackIds = props.trackIds ? new Set(props.trackIds) : selection.selectedTrackIds;
      if (!Number.isSafeInteger(frame) || frame < 0 || trackIds.size === 0) return noopAction(command);
      const targets = targetsAfter(frame, trackIds);
      if (!props.skipConfirm && !targets.length) return noopAction(command);
      // A confirmed track may temporarily have no future segments while a split
      // is queued. Retain the confirmed IDs until execution can resolve them.
      const affectedTrackIds = props.skipConfirm ? trackIds : new Set(targets.map(getAnnotationGroupId));
      if (targets.some((record) => annotation.isLocked(record))) {
        showToast.warning({ title: "Cannot end track", description: "One or more affected annotations are locked." });
        return noopAction(command);
      }

      if (!props.skipConfirm) {
        if (confirmActive) return noopAction(command);
        confirmActive = true;
        const count = affectedTrackIds.size;
        const subject = count === 1 ? "The selected track" : `${count} selected tracks`;
        const owner = count === 1 ? "its" : "their";
        showConfirmDeleteAnnotationsDialog({
          count,
          title: `Set frame ${frame + 1} as the last frame?`,
          description: `${subject} will end at frame ${frame + 1}. All ${owner} annotations after this frame will be deleted.`,
          onConfirm: () => {
            if (!confirmActive) return;
            confirmActive = false;
            driver.command.call(command.name, { frame, trackIds: [...affectedTrackIds], skipConfirm: true });
          },
          onCancel: () => { confirmActive = false; },
        });
        return noopAction(command);
      }

      // Resolve the confirmed tracks only when the serialized command runs.
      // Earlier queued edits may have changed or split their segments.
      let changes: Change[] | undefined;
      const applied: Change[] = [];
      const revert = async () => {
        while (applied.length > 0) {
          const change = applied[applied.length - 1];
          if (change.updated) await store.update(change.original);
          else await store.restore(change.original);
          applied.pop();
        }
      };

      return {
        command: { ...command },
        async do() {
          if (data.annotations !== store || !isEditable() || viewport.isReviewWorkspace) {
            throw new Error("Cannot end track while editing is unavailable");
          }

          const records = changes?.map(({ original }) => original) ?? targetsAfter(frame, affectedTrackIds);
          if (records.some((record) => annotation.isLocked(record))) {
            showToast.warning({ title: "Cannot end track", description: "One or more affected annotations are locked." });
            throw new Error("One or more affected annotations are locked");
          }

          if (!changes) {
            const planned: Change[] = [];
            for (const record of records) {
              const change = planChange(record, frame);
              if (!change) {
                showToast.warning({ title: "Cannot end track", description: "Could not interpolate the cutoff frame." });
                throw new Error("Could not interpolate the cutoff frame");
              }
              planned.push(change);
            }
            changes = planned;
          }

          try {
            for (let index = applied.length; index < changes.length; index++) {
              const change = changes[index];
              if (change.updated) {
                await store.update(change.updated);
                applied.push(change);
              } else {
                // The store removes the item optimistically, including on failure.
                applied.push(change);
                await store.delete(change.original.id);
              }
            }
            const remainingTracks = new Set(store.items.map(getAnnotationGroupId));
            for (const trackId of affectedTrackIds) {
              if (selection.selectedGroupIds.has(trackId) && !remainingTracks.has(trackId)) selection.toggleGroup(trackId);
            }
          } catch (error) {
            await revert();
            throw error;
          }
        },
        undo: revert,
        isCombinable() { return false; },
        combine(previous) { return previous; },
      };
    },
  });
}

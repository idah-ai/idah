// ---------------------------------------------------------------------------
// idah-video:selection.batch-move — Move multiple selected shapes at once
// as a SINGLE undoable action (multi-shape drag).
//
// This command receives pre-captured snapshots (taken before any store
// mutation) so undo restores every annotation's original position in one
// Ctrl+Z, regardless of the anti-blink synchronous upsert that ran before
// this command was dispatched.
//
// Usage:
//   driver.command.call("idah-video:selection.batch-move", {
//     updates: [
//       {
//         annotationId: "...",
//         selection: { frame, angle, points },
//         snapshot: { ... , shape: { frames: [...] } }  // pre-move state
//       },
//       ...
//     ]
//   });
// ---------------------------------------------------------------------------
import { data } from "$lib/state/data.svelte";
import { getInterpolatedFrame } from "$lib/utils/interpolation";
import type { IIdahDriverV2 } from "$idah/v2/types";
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";
import type { AnnotationItem } from "$lib/state/data.svelte";
import { noopAction } from "..";
import { isEditable } from "$lib/state/editor.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import { temporaryKeyframes } from "$lib/state/temporary-keyframes.svelte";
import { buildKeyframeEdit } from "../annotation/_keyframe_edit";

export const command = {
  name: "idah-video:selection.batch-move",
  group: "Selection",
  modes: ["editor"],
  shortcut: null,
  shortDescription: "Move multiple selected shapes",
  longDescription: null,
};

export interface BatchMoveProps {
  updates: Array<{
    annotationId: string;
    selection: IVideoFrameSelection;
    /** Pre-move snapshot captured BEFORE the local store was mutated by the anti-blink upsert. */
    snapshot: AnnotationItem;
  }>;
}

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    group: command.group,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: (opts?: Record<string, unknown>) => {
      const props = opts as unknown as BatchMoveProps | undefined;
      if (!isEditable()) return noopAction(command);
      if (!props?.updates?.length || !data.annotations) return noopAction(command);

      // Use the provided snapshots — they were captured by the caller BEFORE
      // any store mutation, so undo correctly restores the original positions.
      const updates = props.updates.filter((u) => u?.snapshot);
      if (updates.length === 0) return noopAction(command);

      // If points are empty, interpolate from surrounding keyframes
      // (same semantics as keyframe.add).
      const resolvedUpdates = updates
        .map((u) => {
          let selection = { ...u.selection };
          if (!selection.points || selection.points.length === 0) {
            const existingShape = u.snapshot.shape_args as IVideoAnnotationShape;
            const result = getInterpolatedFrame(existingShape, selection.frame, true, u.snapshot.shape_type);
            if (result) {
              selection = { ...selection, angle: result.angle, points: result.points ?? [] };
            }
          }
          const temporaryFrame = temporaryKeyframes.frameOf(u.snapshot);
          return { annotationId: u.annotationId, selection, snapshot: u.snapshot, temporaryFrame };
        });

      if (resolvedUpdates.length === 0) return noopAction(command);

      return {
        command: { ...command },
        async do() {
          // Apply every update — one keyframe write per annotation.
          for (const u of resolvedUpdates) {
            const { frames, start, end } = buildKeyframeEdit(
              u.snapshot.shape_args as IVideoAnnotationShape,
              u.selection,
              u.temporaryFrame,
            );
            if (u.selection.frame === u.temporaryFrame) temporaryKeyframes.set(u.snapshot.id, undefined);

            await data.annotations!.update({
              ...u.snapshot,
              shape_args: { ...u.snapshot.shape_args, start, end, frames },
            });
          }
          viewport.video.currentFrame.value = resolvedUpdates[0]?.selection.frame ?? viewport.video.currentFrame.value;
        },
        async undo() {
          if (!data.annotations) return;
          // Restore every snapshot — ALL shapes return to their pre-move
          // position in a single undo step.
          for (const u of resolvedUpdates) {
            if (u.selection.frame === u.temporaryFrame) temporaryKeyframes.set(u.snapshot.id, u.temporaryFrame);
            await data.annotations.update(u.snapshot);
          }
        },
        isCombinable() {
          return false;
        },
        combine(p) {
          return p;
        },
      };
    },
  });
}

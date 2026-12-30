// ---------------------------------------------------------------------------
// idah-video:annotation.keyframe.add — Add a keyframe to an annotation
// Undoable: removes the keyframe.
//
// Usage:
//   driver.command.call("idah-video:annotation.keyframe.add", {
//     annotationId: "...", selection: { frame, angle, points }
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
import { buildKeyframeEdit } from "./_keyframe_edit";

export const command = {
  name: "idah-video:annotation.keyframe.add",
  group: undefined,
  modes: [] as string[],
  shortcut: null,
  shortDescription: null,
  longDescription: null,
};

export interface KeyframeAddProps {
  annotationId: string;
  selection: IVideoFrameSelection;
}

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: (opts?: Record<string, unknown>) => {
      const props = opts as unknown as KeyframeAddProps | undefined;
      if (!isEditable()) return noopAction(command);
      if (!props || !data.annotations) return noopAction(command);

      const record = data.annotations.items.find((r) => r.id === props.annotationId);
      if (!record) return noopAction(command);

      const snapshot: AnnotationItem = {
        ...record,
        shape_args: { ...record.shape_args, frames: [...((record.shape_args.frames as any[]) ?? [])] },
      };

      // If points are empty, interpolate from surrounding keyframes
      let selection = { ...props.selection };
      if (!selection.points || selection.points.length === 0) {
        const existingShape = snapshot.shape_args as IVideoAnnotationShape;
        const result = getInterpolatedFrame(existingShape, selection.frame, true, snapshot.shape_type);
        if (result) {
          selection = { ...selection, angle: result.angle, points: result.points ?? [] };
        }
      }

      // Read before the viewport's optimistic update changes the store.
      const temporaryFrame = temporaryKeyframes.frameOf(snapshot);
      const editsTemporary = temporaryFrame !== undefined && selection.frame === temporaryFrame;

      return {
        command: { ...command },
        async do() {
          const { frames, start, end } = buildKeyframeEdit(
            snapshot.shape_args as IVideoAnnotationShape,
            selection,
            temporaryFrame,
          );
          if (editsTemporary) temporaryKeyframes.set(snapshot.id, undefined);

          await data.annotations!.update({
            ...snapshot,
            shape_args: { ...snapshot.shape_args, start, end, frames },
          });
          viewport.video.currentFrame.value = selection.frame;
        },
        async undo() {
          if (!data.annotations) return;
          if (editsTemporary) temporaryKeyframes.set(snapshot.id, temporaryFrame);
          await data.annotations.update(snapshot);
          viewport.video.currentFrame.value = selection.frame;
        },
        isCombinable() {
          return false;
        },
        combine(p) {
          return p;
        },
      };
    },
    group: command.group,
  });
}

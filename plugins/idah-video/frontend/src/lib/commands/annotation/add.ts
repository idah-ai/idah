// ---------------------------------------------------------------------------
// idah-video:annotation.add — Create a new annotation (bounding box or polygon)
// Undoable: deletes the created annotation.
//
// Usage:
//   driver.command.call("idah-video:annotation.add", {
//     shape: { type: "idah-video:bounding-box", start: 1, end: 100, frames: [...] },
//     value: { category: "car" }
//   });
// ---------------------------------------------------------------------------
import { data } from "$lib/state/data.svelte";
import type { AnnotationItem } from "$lib/state/data.svelte";
import { selection } from "$lib/state/selection.svelte";
import type { IIdahDriverV2 } from "$idah/v2/types";
import { NON_DRAWABLE_SHAPE_TYPES, VIDEO_POLYGON, type IVideoAnnotationShape } from "$lib/types";
import { recentCategory } from "$lib/state/recent-category";
import { noopAction } from "..";
import { isEditable } from "$lib/state/editor.svelte";
import { draft as polygonDraft } from "./polygon.add_point.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import { uuidv7 } from "uuidv7";
import { temporaryKeyframes } from "$lib/state/temporary-keyframes.svelte";

export const command = {
  name: "idah-video:annotation.add",
  group: undefined,
  modes: [] as string[],
  shortcut: null,
  shortDescription: null,
  longDescription: null,
};

export interface AnnotationAddProps {
  shape: IVideoAnnotationShape;
  shape_type: string;
  category?: string;
  properties?: Record<string, unknown>;
  id?: string;
}

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: (opts?: Record<string, unknown>) => {
      const props = opts as unknown as AnnotationAddProps | undefined;
      if (!isEditable()) return noopAction(command);
      if (!props || !data.annotations) return noopAction(command);

      const createdId = uuidv7();
      const shapeType = props.shape_type;

      // Tracks whether do() has run before. On the first run the annotation is
      // created; on later runs (redo after undo soft-deleted it) it is restored
      // instead, because the backend row still exists (deleted_at set) and a
      // plain create would collide with it.
      let hasRun = false;

      return {
        command: { ...command },
        async do() {
          let created: AnnotationItem;
          if (hasRun) {
            created = await data.annotations!.restore({
              id: createdId,
              shape_type: shapeType,
              shape_args: props.shape,
              category: props.category ?? "",
              properties: props.properties,
            });
          } else {
            created = await data.annotations!.create({
              id: createdId,
              shape_type: shapeType,
              shape_args: props.shape,
              category: props.category ?? "",
              properties: props.properties,
            });
            // A duration over one frame ends on a temporary keyframe.
            if (props.shape.frames?.length > 1) temporaryKeyframes.set(createdId, props.shape.end);
          }
          hasRun = true;
          if (!NON_DRAWABLE_SHAPE_TYPES.has(shapeType)) recentCategory.record(props.category, shapeType);
          // Select the newly created annotation
          selection.selectAnnotation(created as any);
          // Seek to the frame the annotation was created on
          const firstFrame = (props.shape as any).frames?.[0];
          if (firstFrame) viewport.video.currentFrame.value = firstFrame.frame;
          driver.command.call("idah-video:timeline.scroll-to-annotation");
          // Exit drawing mode after successful creation
          driver.setMode("editor");
        },
        async undo() {
          if (data.annotations) {
            await data.annotations.delete(createdId);
          }
          // Restore draft and mode for multi-step shapes
          if (shapeType === VIDEO_POLYGON) {
            const firstFrame = (props.shape as any).frames?.[0];
            if (firstFrame?.points?.length) {
              viewport.video.currentFrame.value = firstFrame.frame;
              polygonDraft.points = firstFrame.points;
            }
            driver.setMode(VIDEO_POLYGON);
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
    group: command.group,
  });
}

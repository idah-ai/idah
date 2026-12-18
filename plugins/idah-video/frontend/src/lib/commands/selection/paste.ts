// ---------------------------------------------------------------------------
// idah-video:selection.paste — Paste copied annotations from clipboard
//
// Creates new annotations with the same shape data, category, and frame timing
// as the copied ones, but with new IDs and new group IDs.
// Pasted annotations are placed at the given cursor position (or, if absent,
// at the center of the viewport).
//
// Timeline-anchored paste: every keyframe is shifted by
// (pasteFrame - copyFrame) so the annotation's geometry at the copy-time
// playhead lands at the paste-time playhead. If the shifted range clips past
// the video bounds, boundary keyframes are synthesized via interpolation.
//
// Usage:
//   driver.command.call("selection.paste", { x: 0.5, y: 0.5 });
// ---------------------------------------------------------------------------
import { data, type AnnotationItem } from "$lib/state/data.svelte";
import { selection } from "$lib/state/selection.svelte";
import { clipboard } from "$lib/state/clipboard.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import { media } from "$lib/state/media.svelte";
import { shiftAndClampShape } from "$lib/utils/frame-shift";
import { ENTRY_ROOT, VIDEO_FRAME } from "$lib/types";
import type { IVideoAnnotationShape, IVideoAnnotationRecord } from "$lib/types";
import { findFrameAnnotation } from "$lib/utils/tagging-annotations";
import { uuidv7 } from "uuidv7";
import type { IIdahDriverV2 } from "$idah/v2/types";
import { noopAction } from "..";
import { isEditable } from "$lib/state/editor.svelte";
import { showToast } from "$lib/components/ui/Toast/index.svelte";

export const command = {
  name: "idah-video:selection.paste",
  group: "Selection",
  modes: ["editor"],
  shortcut: "Control+V",
  shortDescription: "Paste copied annotations",
  longDescription:
    "Paste annotations from the clipboard at the cursor position. Keyframes are shifted along the timeline so the copied geometry lands at the current playhead frame.",
};

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    group: command.group,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: (opts?: Record<string, unknown>) => {
      if (!isEditable()) return noopAction(command);

      if (!clipboard.hasData) return noopAction(command);

      const clipboardData = clipboard.annotations!;
      const centroid = clipboard.centroid;

      // Resolve the paste position ONCE at callback time (when the command is
      // first invoked by call()).  This ensures undo/redo always paste at the
      // same position, even if the cursor or playback head has moved.
      const captureX = (opts?.x as number | undefined) ?? viewport.cursor[0];
      const captureY = (opts?.y as number | undefined) ?? viewport.cursor[1];
      const capturePastePos: [number, number] = [captureX, captureY];
      // Capture the paste-time playhead frame at callback time for redo determinism.
      const capturePasteFrame = viewport.video.currentFrame.value;

      // Pre-generate each entry's id (and each new group id) ONCE here, outside
      // do(). Redo reuses these ids, so later actions on the redo stack (move,
      // delete, update) still refer to the same annotations.
      const groupMap = new Map<string, string>();
      const plannedIds = clipboardData.map((entry) => {
        const newId = uuidv7();
        if (!groupMap.has(entry.groupId)) groupMap.set(entry.groupId, newId);
        return { newId, newGroupId: groupMap.get(entry.groupId)! };
      });

      // Records successfully created by the first do(). Redo restores exactly
      // these instead of creating new ones, because deletes are soft and
      // create() is a plain insert.
      const createdRecords: AnnotationItem[] = [];
      let hasRun = false;

      return {
        command: { ...command },
        async do() {
          // Redo: restore exactly the records created on the first run, reusing
          // their ids. Never re-create — the rows still exist (soft-deleted).
          if (hasRun) {
            for (const record of createdRecords) {
              await data.annotations!.restore(record);
            }
            if (createdRecords.length > 0) {
              selection.selectAnnotations(createdRecords.map((r) => r.id as string));
            }
            return;
          }

          let skippedDuplicateTagCount = 0;
          let skippedOutOfBoundsCount = 0;

          // ── Defensive: reject ENTRY_ROOT in clipboard ────────────────
          // This should be unreachable given copy-time rejection, but paste
          // must never create a second ENTRY_ROOT.
          if (clipboardData.some((e) => e.shape_type === ENTRY_ROOT)) {
            clipboard.clear();
            showToast.error({
              title: "Paste failed",
              description: "The clipboard contains an item that can't be pasted.",
            });
            return;
          }

          // Use the captured values so undo/redo are deterministic regardless
          // of cursor position or playback head at redo time.
          const pastePos = capturePastePos;
          const pasteFrame = capturePasteFrame;

          // Compute the temporal delta once, shared by every entry.
          const delta = pasteFrame - clipboard.copyFrame;

          // Bounds for clamping.
          const MIN_FRAME = 0;
          const MAX_FRAME = media.totalFrames - 1;

          // Spatial anchor is the clipboard centroid (interpolated at copyFrame).
          const anchor: [number, number] = centroid;
          const dx = pastePos[0] - anchor[0];
          const dy = pastePos[1] - anchor[1];

          for (let i = 0; i < clipboardData.length; i++) {
            const entry = clipboardData[i];
            const { newId, newGroupId } = plannedIds[i];

            // Shift and clamp the annotation's keyframes along the timeline.
            const shifted = shiftAndClampShape(
              entry.shape_args as IVideoAnnotationShape,
              delta,
              MIN_FRAME,
              MAX_FRAME,
              entry.shape_type,
            );

            // Non-anchor group members may land entirely outside the video
            // bounds after the shared delta shift — that's expected, not a
            // bug. Silently skip this entry.
            if (shifted.outOfBounds) {
              skippedOutOfBoundsCount++;
              continue;
            }

            // ── VIDEO_FRAME duplicate guard ────────────────────────────
            // At most one idah-video:frame annotation per (frame, category).
            // If a tag of the same category already exists at the target frame,
            // skip creating a duplicate rather than silently overwriting.
            if (entry.shape_type === VIDEO_FRAME) {
              const category = entry.category as string | undefined;
              if (category) {
                const conflict = findFrameAnnotation(
                  (data.annotations?.items ?? []) as IVideoAnnotationRecord[],
                  shifted.start, // === shifted.end for a single-keyframe tag
                  category,
                );
                if (conflict) {
                  skippedDuplicateTagCount++;
                  continue;
                }
              }
            }

            // Apply spatial offset (dx, dy) to every point in the shifted frames.
            const newFrames = shifted.frames.map((f) => ({
              ...f,
              points: f.points.map((p: [number, number]) => [p[0] + dx, p[1] + dy]),
            }));

            const newShapeArgs = {
              ...entry.shape_args,
              start: shifted.start,
              end: shifted.end,
              frames: newFrames,
            };

            const newMetadata: Record<string, unknown> = {
              ...entry.metadata,
              group_id: newGroupId,
              display_group_active: plannedIds.some(
                (piece) => piece.newGroupId === newGroupId && piece.newId !== newId,
              ),
            };
            delete newMetadata.display_numbers;
            delete newMetadata.display_group_numbers;

            const record: AnnotationItem = {
              id: newId,
              shape_type: entry.shape_type,
              shape_args: newShapeArgs,
              category: entry.category ?? "",
              properties: entry.properties ?? {},
              metadata: newMetadata,
            };
            try {
              await data.annotations!.create(record);
              createdRecords.push(record);
            } catch (err) {
              console.error("Paste: failed to create annotation", err);
            }
          }

          // Select the newly created annotations
          if (createdRecords.length > 0) {
            selection.selectAnnotations(createdRecords.map((r) => r.id as string));
          }

          // ── Toast based on how many entries were actually created ────
          const total = clipboardData.length;
          const created = createdRecords.length;
          const skipped = total - created;
          if (created === total) {
            showToast.success({
              title: "Pasted",
              description: `${created} annotation(s) pasted`,
            });
          } else if (created > 0) {
            // Compose a description from all skip reasons that apply.
            const reasons: string[] = [];
            if (skippedDuplicateTagCount > 0) {
              reasons.push(`${skippedDuplicateTagCount} already tagged`);
            }
            if (skippedOutOfBoundsCount > 0) {
              reasons.push(`${skippedOutOfBoundsCount} outside video bounds`);
            }
            const failedCount = skipped - skippedDuplicateTagCount - skippedOutOfBoundsCount;
            if (failedCount > 0) {
              reasons.push(`${failedCount} failed to save`);
            }
            showToast.warning({
              title: "Pasted",
              description: `${created} of ${total} annotations pasted — ${reasons.join(", ")}.`,
            });
          } else if (skippedDuplicateTagCount > 0 && skippedOutOfBoundsCount === 0) {
            showToast.warning({
              title: "Paste skipped",
              description: `All ${total} annotation(s) skipped because the target frame(s) are already tagged with the same category.`,
            });
          } else if (skippedOutOfBoundsCount > 0 && skippedDuplicateTagCount === 0) {
            showToast.warning({
              title: "Paste skipped",
              description: `All ${total} annotation(s) skipped because they would fall outside the video bounds.`,
            });
          } else if (skippedDuplicateTagCount > 0 && skippedOutOfBoundsCount > 0) {
            showToast.warning({
              title: "Paste skipped",
              description: `All ${total} annotation(s) skipped — ${skippedDuplicateTagCount} already tagged, ${skippedOutOfBoundsCount} outside video bounds.`,
            });
          } else {
            showToast.error({
              title: "Paste failed",
              description: "No annotations could be pasted.",
            });
          }

          hasRun = true;
        },
        async undo() {
          // Remove the annotations created by this paste.
          if (data.annotations) {
            for (const record of createdRecords) {
              await data.annotations.delete(record.id as string);
            }
          }
          // Restore previous selection if the pasted set is no longer valid.
          if (selection.selectedAnnotations.every((a) => createdRecords.some((r) => r.id === a.id))) {
            selection.deselect();
          }
        },
        isCombinable() {
          return false;
        },
        combine(p: never) {
          return p;
        },
      };
    },
  });
}

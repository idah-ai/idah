// ---------------------------------------------------------------------------
// removed-tool.ts — Annotations whose tool is no longer in the label config.
//
// A tool (shape type) can be removed from the label config while annotations
// that use it stay in the entry. Those annotations are live, count as errors,
// but are invisible in the editor (their tool no longer has a sidebar entry,
// timeline row or category list), so the annotator cannot see or delete them.
//
// This module holds the single rule that decides which annotations those are.
// ---------------------------------------------------------------------------
import type { IConfig, IIdahDriverV2 } from "$idah/v2/types";

/**
 * Shape types the plugin writes itself and never declares in the label config,
 * so their absence from the config is expected. Deleting them would destroy
 * work the annotator cannot see or recreate through the label editor.
 *
 * The video plugin declares no system shapes (its `entry:root` and
 * `idah-video:frame` tags are normal, configurable tools).
 */
const SYSTEM_SHAPE_TYPES: ReadonlySet<string> = new Set<string>();

/** The shared delete command; deleting through it keeps undo and history working. */
export const DELETE_COMMAND = "idah-video:selection.delete";

/** The minimal annotation shape this rule needs. */
export interface ShapedAnnotation {
  id: string;
  shape_type?: string;
  deleted_at?: unknown;
}

/**
 * Whether a live annotation's tool is no longer in the label config.
 *
 * A removed category or property does NOT count: the tool itself is still
 * configured, so `shape_type` is present in the config.
 */
export function hasRemovedTool(config: IConfig, shapeType: string | undefined): boolean {
  if (typeof shapeType !== "string" || shapeType.length === 0) return false;
  if (SYSTEM_SHAPE_TYPES.has(shapeType)) return false;
  return !(shapeType in config);
}

/** Live annotations whose tool is no longer in the label config, in list order. */
export function annotationsWithRemovedTool<T extends ShapedAnnotation>(
  config: IConfig,
  annotations: readonly T[],
): T[] {
  return annotations.filter((ann) => !ann.deleted_at && hasRemovedTool(config, ann.shape_type));
}

/** Ids of the removed-tool annotations that may be deleted (locked ones excluded). */
export function deletableRemovedToolIds<T extends ShapedAnnotation>(
  config: IConfig,
  annotations: readonly T[],
  isLocked: (ann: T) => boolean,
): string[] {
  return annotationsWithRemovedTool(config, annotations)
    .filter((ann) => !isLocked(ann))
    .map((ann) => ann.id);
}

/**
 * Delete exactly these ids through the shared selection-delete command, so the
 * whole batch is one undoable action (never the delete-all command).
 */
export function deleteAnnotationsByIds(driver: IIdahDriverV2, ids: readonly string[]): void {
  if (ids.length === 0) return;
  driver.command.call(DELETE_COMMAND, { skipConfirm: true, ids: [...ids] });
}

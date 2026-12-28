// ---------------------------------------------------------------------------
// utils/annotation-order.ts — Creation ordering for annotations
// ---------------------------------------------------------------------------
import type { IAnnotationRecord } from "$idah/v2/types";

// The server assigns `created_at`, so a missing one means "just drawn": newest.
const createdAtMs = (ann: IAnnotationRecord): number =>
  ann.created_at ? Date.parse(ann.created_at) : Number.MAX_SAFE_INTEGER;

/**
 * Return a copy of `annotations` sorted by creation, earliest first.
 *
 * Annotations drawn since the last page load have no `created_at` yet: they come
 * last, in their input order. Pass them in a selection-independent order
 * (the store's), or the result changes with the selection.
 */
export function sortByCreation<T extends IAnnotationRecord>(annotations: T[]): T[] {
  return annotations
    .map((ann) => ({ ann, ts: createdAtMs(ann) }))
    .sort((a, b) => a.ts - b.ts)
    .map((entry) => entry.ann);
}

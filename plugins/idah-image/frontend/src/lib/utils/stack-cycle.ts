// ---------------------------------------------------------------------------
// utils/stack-cycle.ts — Pure helpers for annotation stack cycling
//
// Separated from ShapesContainer.svelte so the core cycling logic can be
// unit-tested without Svelte reactivity.
// ---------------------------------------------------------------------------

/**
 * Given the current hover stack (topmost first) and an optional selected
 * annotation ID, return the index the cycle should start at.
 *
 * When the selected annotation is in the stack, the cycle starts at its
 * position so the preview naturally shows the next one deeper.  When it
 * isn't (e.g. the user moved to a different stack), start at 0.
 */
export function resolveInitialIndex(
  stack: string[],
  selectedId: string | null | undefined,
): number {
  if (!selectedId) return 0;
  const idx = stack.indexOf(selectedId);
  return idx >= 0 ? idx : 0;
}

/**
 * Advance the cycle by `direction` (+1 = deeper, -1 = shallower) and
 * return the new index together with the annotation ID at that position.
 *
 * Returns `null` when the stack is too small to cycle.
 */
export function cycleNext(
  stack: string[],
  currentIndex: number,
  direction: number,
): { nextIndex: number; targetId: string } | null {
  if (stack.length <= 1) return null;
  const n = stack.length;
  const nextIndex = ((currentIndex + direction) % n + n) % n;
  return { nextIndex, targetId: stack[nextIndex] };
}

/**
 * Compute the preview annotation ID — the one that will be selected on the
 * next Alt+Click.  Always shows `(index + 1) % n` (one deeper).
 * Returns `null` when fewer than 2 annotations are stacked.
 */
export function computePreviewId(
  stack: string[],
  currentIndex: number,
): string | null {
  if (stack.length <= 1) return null;
  return stack[(currentIndex + 1) % stack.length];
}
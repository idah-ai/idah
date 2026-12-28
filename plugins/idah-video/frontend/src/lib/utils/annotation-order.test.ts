import { describe, expect, it } from "vitest";
import type { IAnnotationRecord } from "$idah/v2/types";
import { VIDEO_BOUNDING_BOX } from "$lib/types";
import { sortByCreation } from "./annotation-order";
import { hitTestStack } from "./hit-test-stack";
import { cycleNext, resolveInitialIndex } from "./stack-cycle";

/** Square centred on (0.5, 0.5), so every box is under the same cursor. */
function box(id: string, half: number, created_at?: string): IAnnotationRecord {
  const [lo, hi] = [0.5 - half, 0.5 + half];
  const points = [[lo, lo], [hi, lo], [hi, hi], [lo, hi]];
  return {
    id,
    shape_type: VIDEO_BOUNDING_BOX,
    shape_args: { start: 0, end: 0, frames: [{ frame: 0, points, angle: 0 }] },
    created_at,
  } as unknown as IAnnotationRecord;
}

const ids = (anns: IAnnotationRecord[]) => anns.map((a) => a.id);

describe("sortByCreation", () => {
  it("sorts by creation date, earliest first, without mutating the input", () => {
    const input = [box("b", 0.2, "2026-01-02T00:00:00Z"), box("a", 0.4, "2026-01-01T00:00:00Z")];
    expect(ids(sortByCreation(input))).toEqual(["a", "b"]);
    expect(ids(input)).toEqual(["b", "a"]);
  });

  it("puts annotations without a creation date last, in their input order", () => {
    const input = [box("new1", 0.4), box("old", 0.3, "2026-01-01T00:00:00Z"), box("new2", 0.2)];
    expect(ids(sortByCreation(input))).toEqual(["old", "new1", "new2"]);
  });

  it("reaches every annotation when the index is resolved from the selection each time", () => {
    const items = [box("a", 0.4), box("b", 0.3), box("c", 0.2)];
    let selected: string | null = null;
    const visited: string[] = [];
    for (let i = 0; i < 4; i++) {
      const stack = hitTestStack([0.5, 0.5], sortByCreation(items), 0, 100, 100);
      selected = cycleNext(stack, resolveInitialIndex(stack, selected), 1)!.targetId;
      visited.push(selected);
    }
    expect(visited).toEqual(["b", "a", "c", "b"]);
  });
});

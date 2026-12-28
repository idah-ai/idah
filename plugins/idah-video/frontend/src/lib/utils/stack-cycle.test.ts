// ---------------------------------------------------------------------------
// utils/stack-cycle.test.ts — Tests for annotation stack cycling
// ---------------------------------------------------------------------------
import { describe, it, expect } from "vitest";
import { resolveInitialIndex, cycleNext, computePreviewId } from "./stack-cycle";

describe("resolveInitialIndex", () => {
  const stack = ["a", "b", "c"]; // a = top, c = bottom

  it("returns the position of the selected annotation in the stack", () => {
    expect(resolveInitialIndex(stack, "a")).toBe(0);
    expect(resolveInitialIndex(stack, "b")).toBe(1);
    expect(resolveInitialIndex(stack, "c")).toBe(2);
  });

  it("returns 0 when selectedId is null or undefined", () => {
    expect(resolveInitialIndex(stack, null)).toBe(0);
    expect(resolveInitialIndex(stack, undefined)).toBe(0);
  });

  it("returns 0 when the selected annotation is not in the stack", () => {
    expect(resolveInitialIndex(stack, "z")).toBe(0);
  });

  it("returns 0 for an empty stack", () => {
    expect(resolveInitialIndex([], "a")).toBe(0);
  });
});

describe("cycleNext", () => {
  const stack = ["a", "b", "c"]; // a = top, c = bottom

  it("returns null when stack has 0 or 1 items", () => {
    expect(cycleNext([], 0, 1)).toBeNull();
    expect(cycleNext(["a"], 0, 1)).toBeNull();
  });

  it("advances deeper (+1) and wraps around", () => {
    // a (index 0) → b (index 1)
    expect(cycleNext(stack, 0, 1)).toEqual({ nextIndex: 1, targetId: "b" });
    // b (index 1) → c (index 2)
    expect(cycleNext(stack, 1, 1)).toEqual({ nextIndex: 2, targetId: "c" });
    // c (index 2) → a (index 0, wrap)
    expect(cycleNext(stack, 2, 1)).toEqual({ nextIndex: 0, targetId: "a" });
  });

  it("goes shallower (-1) and wraps around", () => {
    // c (index 2) → b (index 1)
    expect(cycleNext(stack, 2, -1)).toEqual({ nextIndex: 1, targetId: "b" });
    // b (index 1) → a (index 0)
    expect(cycleNext(stack, 1, -1)).toEqual({ nextIndex: 0, targetId: "a" });
    // a (index 0) → c (index 2, wrap)
    expect(cycleNext(stack, 0, -1)).toEqual({ nextIndex: 2, targetId: "c" });
  });

  it("handles direction values other than ±1", () => {
    // +2 from index 0 → index 2
    expect(cycleNext(stack, 0, 2)).toEqual({ nextIndex: 2, targetId: "c" });
    // +5 from index 0 → index 2 ((0+5)%3 = 2)
    expect(cycleNext(stack, 0, 5)).toEqual({ nextIndex: 2, targetId: "c" });
  });

  it("full cycle through 3 annotations with +1 reproduces the depth bug scenario", () => {
    // Start with 'a' selected at index 0
    let idx = resolveInitialIndex(stack, "a"); // 0
    expect(idx).toBe(0);

    // Cycle 1: a → b
    let next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("b");
    idx = next.nextIndex;

    // Cycle 2: b → c
    next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("c");
    idx = next.nextIndex;

    // Cycle 3: c → a (wrap)
    next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("a");
    idx = next.nextIndex;

    // All three were visited — the depth bug (never reaching the third) is gone
    expect(idx).toBe(0);
  });

  it("full cycle through 3 annotations starting from middle (reorder-after-selection scenario)", () => {
    // User had 'b' selected, moves to a new stack — index resolves to b's position
    let idx = resolveInitialIndex(stack, "b"); // 1
    expect(idx).toBe(1);

    // Preview should show c (next deeper from b)
    expect(computePreviewId(stack, idx)).toBe("c");

    // Cycle 1: b → c
    let next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("c");
    idx = next.nextIndex;

    // Cycle 2: c → a (wrap)
    next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("a");
    idx = next.nextIndex;

    // Cycle 3: a → b
    next = cycleNext(stack, idx, 1)!;
    expect(next.targetId).toBe("b");
  });
});

describe("computePreviewId", () => {
  const stack = ["a", "b", "c"];

  it("returns null for 0 or 1 items", () => {
    expect(computePreviewId([], 0)).toBeNull();
    expect(computePreviewId(["a"], 0)).toBeNull();
  });

  it("shows the next annotation deeper than the current index", () => {
    // At index 0 (a), preview should be b
    expect(computePreviewId(stack, 0)).toBe("b");
    // At index 1 (b), preview should be c
    expect(computePreviewId(stack, 1)).toBe("c");
    // At index 2 (c), preview should be a (wrap)
    expect(computePreviewId(stack, 2)).toBe("a");
  });
});
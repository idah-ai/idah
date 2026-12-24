import { describe, expect, it, vi } from "vitest";

import { annotationColor, annotationFillOpacity } from "./color";

vi.mock("$lib/state/ui.svelte", () => ({ ui: {} }));
vi.mock("$lib/state/driver.svelte", () => ({ getDriver: vi.fn() }));

describe("annotationFillOpacity", () => {
  it.each([
    ["random", false, 0.5],
    ["category", false, 0.4],
    ["random", true, 0.7],
    ["category", true, 0.7],
  ] as const)("scales %s fill when selected=%s", (mode, selected, base) => {
    expect(annotationFillOpacity(mode, selected, 0)).toBe(0);
    expect(annotationFillOpacity(mode, selected, 50)).toBe(base / 2);
    expect(annotationFillOpacity(mode, selected, 100)).toBe(base);
  });
});

describe("annotationColor", () => {
  it("generates a stable color at 85% saturation and 55% lightness", () => {
    // The ID hashes to a hue of 266.06 degrees.
    const annotation = { id: "annotation-3" };
    const color = annotationColor("random", annotation);
    expect(color).toBe("#7f2bee");
    expect(annotationColor("random", annotation)).toBe(color);
  });

  it("uses the generated fallback only when a category color is unavailable in category mode", () => {
    const annotation = { id: "annotation-3", category: "car" };
    const generated = annotationColor("random", annotation);
    expect(annotationColor("category", { id: annotation.id })).toBe(generated);
    expect(annotationColor("category", annotation, () => null)).toBe(generated);
    expect(annotationColor("category", annotation, () => "#abcdef")).toBe("#abcdef");
  });

  it("uses the group ID for a consistent color across frames", () => {
    const metadata = { group_id: "annotation-3" };
    const expected = annotationColor("random", { id: metadata.group_id });
    expect(annotationColor("random", { id: "frame-1", metadata })).toBe(expected);
    expect(annotationColor("random", { id: "frame-2", metadata })).toBe(expected);
  });
});

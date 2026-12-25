// ---------------------------------------------------------------------------
// _AnnotationTrackInfo.test.ts — Regression test for a timeline row whose
// annotation tool was removed from the label config.
//
// The row used to read `getDriver().config[shapeType].values.find(...)`. When
// the annotation's tool was deleted from the config, `config[shapeType]` is
// undefined and reading `.values` threw, crashing the whole timeline render —
// which surfaced as missing rows, the delete dialog needing two clicks, and the
// category dropdown reopening empty. The component now resolves the category
// through `categoryForShape`, which tolerates a missing tool and yields the
// existing "label not found" state.
//
// There is no DOM rendering harness in this plugin, so this test pins the exact
// expression the component's script relies on.
// ---------------------------------------------------------------------------
import { describe, it, expect } from "vitest";

import { categoryForShape } from "$lib/utils/annotation";
import type { IConfig } from "$idah/v2/types";

const config: IConfig = {
  "idah-video:polygon": {
    values: [{ id: "vehicle/car", label: "Car", color: null, text_color: null }],
    properties: [],
  },
};

/** The exact derived expressions in _AnnotationTrackInfo.svelte. */
function trackState(shapeType: string, category: string) {
  const resolved = categoryForShape(config, shapeType, category);
  return { category: resolved, foundCategory: resolved !== undefined };
}

describe("_AnnotationTrackInfo category resolution", () => {
  it("resolves the category when the tool is still configured", () => {
    const state = trackState("idah-video:polygon", "vehicle/car");
    expect(state.category?.label).toBe("Car");
    expect(state.foundCategory).toBe(true);
  });

  it("shows the label-not-found state without throwing when the tool was removed", () => {
    // The old `config[shapeType].values` access threw here; the helper returns
    // undefined instead, which is the component's "label not found" state.
    const state = trackState("idah-video:rectangle", "vehicle/car");
    expect(state.category).toBeUndefined();
    expect(state.foundCategory).toBe(false);
  });
});

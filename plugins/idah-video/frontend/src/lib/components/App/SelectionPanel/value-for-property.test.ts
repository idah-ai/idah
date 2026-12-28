// ---------------------------------------------------------------------------
// value-for-property.test.ts — the value a property component displays.
//
// There is no DOM harness in this plugin, so this pins the pure helper the
// property components read through: a well-typed value is shown, a wrong-typed
// one is put aside (undefined) so bits-ui and the inputs never see it, and the
// stored value is left unchanged.
// ---------------------------------------------------------------------------
import { describe, expect, it } from "vitest";

import type { IConfigProperty, IConfigPropertyType } from "$idah/v2/types";
import { previousValueText, valueForProperty } from "./index";

const property = (type: IConfigPropertyType): IConfigProperty => ({
  id: "p",
  label: "P",
  description: "",
  type,
  required: false,
  visibility: true,
  format: {},
});

describe("valueForProperty", () => {
  it("returns a well-typed value unchanged", () => {
    expect(valueForProperty("abc", property("text"))).toBe("abc");
    expect(valueForProperty(5, property("integer"))).toBe(5);
    expect(valueForProperty(true, property("boolean"))).toBe(true);
    expect(valueForProperty("a", property("single-select"))).toBe("a");
    expect(valueForProperty(["a"], property("multi-select"))).toEqual(["a"]);
  });

  it("returns undefined for a missing value", () => {
    expect(valueForProperty(undefined, property("text"))).toBeUndefined();
    expect(valueForProperty(null, property("text"))).toBeUndefined();
  });

  it("puts aside a wrong-typed value for every type", () => {
    const wrong: Record<string, unknown[]> = {
      text: [5, 1.5, true, ["a"], [1, 2], {}],
      integer: ["abc", 1.5, true, ["a"], [1, 2], {}, ""],
      boolean: ["abc", 5, 1.5, ["a"], [1, 2], {}, ""],
      "single-select": [5, 1.5, true, ["a"], [1, 2], {}],
      "multi-select": ["abc", 5, 1.5, true, [1, 2], {}, ""],
    };
    for (const [type, values] of Object.entries(wrong)) {
      for (const value of values) {
        expect(valueForProperty(value, property(type as IConfigPropertyType))).toBeUndefined();
      }
    }
  });

  it("puts aside NaN for an integer (a cleared input)", () => {
    expect(valueForProperty(NaN, property("integer"))).toBeUndefined();
  });

  it("puts aside a multi-select with any non-string item", () => {
    expect(valueForProperty(["a", 1], property("multi-select"))).toBeUndefined();
  });

  it("keeps a single-select option id that no longer exists (it is well-typed)", () => {
    expect(valueForProperty("gone", property("single-select"))).toBe("gone");
  });
});

describe("previousValueText", () => {
  it("renders a short value as JSON", () => {
    expect(previousValueText("abc")).toBe('"abc"');
    expect(previousValueText(5)).toBe("5");
  });

  it("cuts a long value at 40 characters", () => {
    const text = previousValueText("x".repeat(100));
    expect(text.length).toBe(41); // 40 characters plus the ellipsis
    expect(text.endsWith("…")).toBe(true);
  });
});

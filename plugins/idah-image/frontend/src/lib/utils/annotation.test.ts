import { describe, expect, it } from "vitest";

import type { IConfig } from "$idah/v2/types";
import { categoryForShape } from "./annotation";

const config: IConfig = {
  rectangle: { values: [{ id: "cat", label: "Cat", color: null, text_color: null }], properties: [] },
  polygon: { values: [{ id: "dog", label: "Dog", color: null, text_color: null }], properties: [] },
};

describe("categoryForShape", () => {
  it("does not find a category configured only for another shape", () => {
    expect(categoryForShape(config, "rectangle", "dog")).toBeUndefined();
  });

  it("uses the current shape's label when category IDs overlap", () => {
    const overlapping: IConfig = {
      rectangle: { ...config.rectangle, values: [{ ...config.rectangle.values[0], label: "Rectangle cat" }] },
      polygon: { ...config.polygon, values: [{ ...config.polygon.values[0], id: "cat", label: "Polygon cat" }] },
    };
    expect(categoryForShape(overlapping, "rectangle", "cat")?.label).toBe("Rectangle cat");
  });
});

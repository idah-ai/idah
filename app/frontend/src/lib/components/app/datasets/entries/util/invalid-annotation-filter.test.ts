import { describe, expect, it } from "vitest";

import { invalidAnnotationFilterChanges } from "./invalid-annotation-filter";

describe("invalidAnnotationFilterChanges", () => {
  it("clears other user filters when enabled", () => {
    expect(invalidAnnotationFilterChanges({ status: "pending", priority: "high" }, true)).toEqual({
      status: undefined,
      priority: undefined,
      has_invalid_annotation: true,
    });
  });

  it("clears the invalid-annotation filter when disabled", () => {
    expect(invalidAnnotationFilterChanges({ has_invalid_annotation: "true" }, false)).toEqual({
      has_invalid_annotation: undefined,
    });
  });
});

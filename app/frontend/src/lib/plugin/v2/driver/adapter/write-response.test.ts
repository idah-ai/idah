import { describe, expect, it } from "vitest";

import { labelConfigCheckFieldsFromResponse, mergeLabelConfigCheckFields } from "./write-response";
import type { IAnnotationRecord } from "../../types";

const record: IAnnotationRecord = {
  id: "ann-1",
  shape_type: "idah-video:bounding-box",
  shape_args: { start: 1, end: 2 },
  category: "vehicles/car",
  properties: { note: "mine" },
  label_config_checked_version_id: "v1",
  label_config_has_errors: true,
};

describe("labelConfigCheckFieldsFromResponse", () => {
  it("reads the four check fields off a write response", () => {
    const fields = labelConfigCheckFieldsFromResponse({
      id: "ann-1",
      label_config_version_id: "v2",
      label_config_checked_version_id: "v2",
      label_config_issues: [{ code: "unknown_tool", severity: "error" }],
      label_config_has_errors: true,
      dataset_label_config_version_id: "v2",
    });
    expect(fields).toEqual({
      label_config_version_id: "v2",
      label_config_checked_version_id: "v2",
      label_config_issues: [{ code: "unknown_tool", severity: "error" }],
      label_config_has_errors: true,
    });
  });

  it("returns null for a response without them (e.g. write_shapes)", () => {
    expect(labelConfigCheckFieldsFromResponse({ dataset_label_config_version_id: "v2" })).toBeNull();
    expect(labelConfigCheckFieldsFromResponse(undefined)).toBeNull();
    expect(labelConfigCheckFieldsFromResponse("nope")).toBeNull();
  });
});

describe("mergeLabelConfigCheckFields", () => {
  it("replaces only the check fields, never the user's", () => {
    const merged = mergeLabelConfigCheckFields(record, {
      id: "ann-1",
      label_config_checked_version_id: "v2",
      label_config_has_errors: false,
      // Echoed user fields must be ignored.
      category: "SERVER",
      properties: { note: "server" },
      shape_args: { start: 9, end: 10 },
    });
    expect(merged.label_config_checked_version_id).toBe("v2");
    expect(merged.label_config_has_errors).toBe(false);
    expect(merged.category).toBe("vehicles/car");
    expect(merged.properties).toEqual({ note: "mine" });
    expect(merged.shape_args).toEqual({ start: 1, end: 2 });
  });

  it("returns the record unchanged when the response carries no check fields", () => {
    expect(mergeLabelConfigCheckFields(record, { dataset_label_config_version_id: "v2" })).toBe(record);
  });
});

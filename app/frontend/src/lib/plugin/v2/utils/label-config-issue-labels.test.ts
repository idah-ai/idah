import { describe, expect, it } from "vitest";

import { LABEL_CONFIG_ISSUE_LABELS, labelConfigIssueLabel } from "./label-config-issue-labels";

import labelsJson from "../../../../../../../common/data/label_config_issue_labels.json";

const expected = labelsJson as unknown as Record<string, string>;

describe("labelConfigIssueLabel", () => {
  it("equals the shared label file (minus its _comment)", () => {
    const { _comment: _ignored, ...labels } = expected;
    expect(LABEL_CONFIG_ISSUE_LABELS).toEqual(labels);
  });

  it("maps every stored issue code to a readable label", () => {
    expect(LABEL_CONFIG_ISSUE_LABELS).toEqual({
      unknown_tool: "Unknown tool",
      unknown_category: "Label not found",
      unknown_property: "Unknown property",
      type_mismatch: "Wrong value type",
      unknown_option: "Unknown option",
      out_of_range: "Out of range",
      missing_required: "Missing required value",
      hidden_value: "Hidden value (warning)",
    });
  });

  it("returns the readable label for a known code", () => {
    expect(labelConfigIssueLabel("unknown_category")).toBe("Label not found");
  });

  it("falls back to the code for an unknown one", () => {
    expect(labelConfigIssueLabel("something_new")).toBe("something_new");
  });
});

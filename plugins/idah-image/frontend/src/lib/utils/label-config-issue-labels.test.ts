import { describe, expect, it } from "vitest";

import { LABEL_CONFIG_ISSUE_LABELS, labelConfigIssueLabel } from "./label-config-issue-labels";

import labelsJson from "../../../../../../common/data/label_config_issue_labels.json";

const expected = labelsJson as unknown as Record<string, string>;

describe("labelConfigIssueLabel", () => {
  it("equals the shared label file (minus its _comment)", () => {
    const { _comment: _ignored, ...labels } = expected;
    expect(LABEL_CONFIG_ISSUE_LABELS).toEqual(labels);
  });

  it("returns the readable label for a known code", () => {
    expect(labelConfigIssueLabel("unknown_category")).toBe("Label not found");
  });

  it("falls back to the code for an unknown one", () => {
    expect(labelConfigIssueLabel("something_new")).toBe("something_new");
  });
});

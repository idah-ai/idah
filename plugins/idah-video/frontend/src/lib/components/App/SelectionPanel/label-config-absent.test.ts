// ---------------------------------------------------------------------------
// label-config-absent.test.ts — a plugin on an older host.
//
// The driver contract is data-only: a newer plugin installed on an older host
// never receives the new label-config fields. There is no DOM harness in this
// plugin, so this test pins the exact field-access expressions the panel's
// components rely on, against a record that lacks every new field, so a
// regression that assumes the fields are present is caught.
// ---------------------------------------------------------------------------
import { describe, expect, it } from "vitest";

import { labelConfigIssueLabel } from "$lib/utils/label-config-issue-labels";
import type { IVideoAnnotationRecord } from "$lib/types";

/** A record as an older host returns it: no label_config_* fields at all. */
const bareRecord = {
  id: "ann-1",
  shape_type: "idah-video:bounding-box",
  shape_args: {},
  category: "vehicle/car",
} as unknown as IVideoAnnotationRecord;

describe("a record without the new label-config fields", () => {
  it("counts no errors and no warnings (the error icon)", () => {
    const live = [bareRecord].filter((a) => !a.deleted_at);
    const errorCount = live.filter((a) => a.label_config_has_errors === true).length;
    const warningCount = live.filter(
      (a) => a.label_config_has_errors !== true && (a.label_config_issues?.length ?? 0) > 0,
    ).length;
    expect(errorCount).toBe(0);
    expect(warningCount).toBe(0);
  });

  it("yields no readable error labels (the list item)", () => {
    const errorLabels = [
      ...new Set(
        (bareRecord.label_config_issues ?? [])
          .filter((issue) => issue.severity === "error")
          .map((issue) => labelConfigIssueLabel(issue.code)),
      ),
    ];
    expect(errorLabels).toEqual([]);
  });
});

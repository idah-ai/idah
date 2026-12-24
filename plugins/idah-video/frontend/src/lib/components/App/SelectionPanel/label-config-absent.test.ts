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

import type { IIdahDriverV2 } from "$idah/v2/types";
import { groupIssueMessages } from "$lib/utils/label-config-issue-message";
import type { IVideoAnnotationRecord } from "$lib/types";

/** A record as an older host returns it: no label_config_* fields at all. */
const bareRecord = {
  id: "ann-1",
  shape_type: "idah-video:bounding-box",
  shape_args: {},
  category: "vehicle/car",
} as unknown as IVideoAnnotationRecord;

/** A driver as an older host would have it: no configuration. */
const driver = { config: {} } as unknown as IIdahDriverV2;

describe("a record without the new label-config fields", () => {
  it("counts no errors and no warnings (the error icon)", () => {
    const live = [bareRecord].filter((a) => !a.deleted_at);
    const errorCount = live.filter((a) => a.label_config_has_errors === true).length;
    const warningCount = live.filter(
      (a) => a.label_config_has_errors !== true && (a.label_config_issues?.length ?? 0) > 0,
    ).length;
    expect(errorCount).toBe(0);
    expect(warningCount).toBe(0);
    expect(groupIssueMessages(live, driver)).toEqual([]);
  });

  it("yields no readable error groups (the list item)", () => {
    const errorGroups = groupIssueMessages([bareRecord], driver).filter((group) => group.severity === "error");
    expect(errorGroups).toEqual([]);
  });
});

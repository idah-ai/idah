import { describe, expect, it } from "vitest";

import type { EntryStatRecord } from "@/data/model/dataset/entry-stats/record";
import { issueCountsByEntry } from "./issue-counts";

describe("issueCountsByEntry", () => {
  it("maps the page's issue stats by entry and leaves missing rows at zero", () => {
    const stats = [{ entry_id: "one", value: "2" }] as EntryStatRecord[];
    expect(issueCountsByEntry(["one", "two"], stats)).toEqual({ one: 2, two: 0 });
  });
});

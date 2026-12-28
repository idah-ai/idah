import { describe, expect, it } from "vitest";

import { configGroupLabel, groupConfigKeys } from "./label-config-groups";

const shapes = { "bounding-box": { label: "Bounding box" }, polygon: { label: "Polygon" } };
const tagging = { root: { label: "Root" } };

describe("configGroupLabel", () => {
  it("labels a shape key", () => {
    expect(configGroupLabel("idah-video:bounding-box", shapes, tagging)).toBe("Shapes");
  });

  it("labels entry:root as Tagging", () => {
    expect(configGroupLabel("entry:root", shapes, tagging)).toBe("Tagging");
  });

  it("labels a tagging key", () => {
    expect(configGroupLabel("idah-video:root", shapes, tagging)).toBe("Tagging");
  });

  it("returns null for an unknown key", () => {
    expect(configGroupLabel("idah-video:unknown", shapes, tagging)).toBeNull();
  });
});

describe("groupConfigKeys", () => {
  it("groups consecutive keys of the same section", () => {
    const groups = groupConfigKeys(["idah-video:bounding-box", "idah-video:polygon", "entry:root"], shapes, tagging);

    expect(groups).toEqual([
      { group: "Shapes", keys: ["idah-video:bounding-box", "idah-video:polygon"] },
      { group: "Tagging", keys: ["entry:root"] },
    ]);
  });

  it("merges a section that is split by an interleaved key", () => {
    const groups = groupConfigKeys(["idah-video:bounding-box", "entry:root", "idah-video:polygon"], shapes, tagging);

    expect(groups).toEqual([
      { group: "Shapes", keys: ["idah-video:bounding-box", "idah-video:polygon"] },
      { group: "Tagging", keys: ["entry:root"] },
    ]);
  });

  it("emits one group per section, so the editor's keyed each has unique keys", () => {
    const groups = groupConfigKeys(
      ["idah-video:bounding-box", "entry:root", "idah-video:polygon", "idah-video:root"],
      shapes,
      tagging,
    );

    const labels = groups.map((group) => group.group);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

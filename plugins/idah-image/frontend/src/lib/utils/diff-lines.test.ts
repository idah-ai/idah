// diff-lines.test.ts — parsePath and diffLines, matching the reference
// HISTORY_DIFF_SPEC.md worked examples.

import { describe, it, expect } from "vitest";
import { parsePath, diffLines, firstFrame, versionChangeLabel, MAX_LINES, type ChangeEntry } from "./diff-lines";

const text = (changes: ChangeEntry[]) => diffLines(changes).map((l) => `${l.sign}${l.text}`);

describe("parsePath", () => {
  it("round-trips plain and keyed segments", () => {
    expect(parsePath("shape_args").map((s) => s.name)).toEqual(["shape_args"]);
    expect(parsePath("shape_args.frames").map((s) => s.name)).toEqual(["shape_args", "frames"]);
    const keyed = parsePath("shape_args.frames[frame=57].points");
    expect(keyed.map((s) => s.name)).toEqual(["shape_args", "frames", "points"]);
    expect(keyed[1].keyed).toEqual({ key: "frame", value: 57 });
  });

  it("escapes segment separators in hash keys", () => {
    // a.b, c[d, e]f, g\h
    const paths = ["a\\.b", "c\\[d", "e\\]f", "g\\\\h"];
    expect(paths.map((p) => parsePath(p).map((s) => s.name))).toEqual([["a.b"], ["c[d"], ["e]f"], ["g\\h"]]);
  });

  it("keeps dots inside brackets as part of the value", () => {
    const segs = parsePath('shape_args.frames[frame="5.7"].points');
    expect(segs[1].keyed).toEqual({ key: "frame", value: "5.7" });
  });

  it("parses a string key with ] \\ and quotes", () => {
    const segs = parsePath('shape_args.frames[frame="a\\"b\\]c"]');
    expect(segs[1].keyed?.key).toBe("frame");
    expect(segs[1].keyed?.value).toBe('a"b]c');
  });
});

describe("diffLines", () => {
  it("prints parent segments once as context and aligns changed attrs", () => {
    const lines = text([["~", "shape_args.frames[frame=57].points", [1, 2], [3, 4]]]);
    expect(lines).toContain(" shape_args:");
    expect(lines).toContain("   frames:");
    expect(lines).toContain("     - frame: 57");
    expect(lines).toContain("-      points: [1, 2]");
    expect(lines).toContain("+      points: [3, 4]");
  });

  it("prints a removed keyed item with its identity key on the dash line", () => {
    const lines = text([["-", "shape_args.frames[frame=100]", { frame: 100, points: [[0.22, 0.52]], angle: 0 }, null]]);
    expect(lines).toContain(" shape_args:");
    expect(lines).toContain("   frames:");
    expect(lines).toContain("-    - frame: 100");
    expect(lines).toContain("-      points: [[0.22, 0.52]]");
    expect(lines).toContain("-      angle: 0");
  });

  it("renders a full created/baseline payload", () => {
    const lines = text([
      ["+", "shape_type", null, "idah-video:bounding-box"],
      ["+", "shape_args", null, { start: 60, end: 180, frames: [{ frame: 60, points: [[0.07, 0.36]], angle: 0 }] }],
      ["+", "category", null, "cyclist"],
    ]);
    expect(lines).toContain('+shape_type: "idah-video:bounding-box"');
    expect(lines).toContain("+shape_args:");
    expect(lines).toContain("+  start: 60");
    expect(lines).toContain("+  end: 180");
    expect(lines).toContain("+  frames:");
    expect(lines).toContain("+    - frame: 60");
    expect(lines).toContain("+      points: [[0.07, 0.36]]");
    expect(lines).toContain("+      angle: 0");
    expect(lines).toContain('+category: "cyclist"');
  });

  it("renders null on either side", () => {
    const lines = text([["~", "deleted_at", null, "2026-01-01T00:00:00Z"]]);
    expect(lines).toContain("-deleted_at: null");
    expect(lines).toContain('+deleted_at: "2026-01-01T00:00:00Z"');
  });

  it("renders a type change", () => {
    const lines = text([["~", "a", { b: 1 }, [1]]]);
    expect(lines).toContain("-a:");
    expect(lines).toContain("-  b: 1");
    expect(lines).toContain("+a: [1]");
  });

  it("renders a whole-array ~", () => {
    const lines = text([
      [
        "~",
        "shape_args.points",
        [
          [0, 0],
          [1, 1],
        ],
        [
          [0, 0],
          [1, 2],
        ],
      ],
    ]);
    expect(lines).toContain(" shape_args:");
    expect(lines).toContain("-  points: [[0, 0], [1, 1]]");
    expect(lines).toContain("+  points: [[0, 0], [1, 2]]");
  });

  it("caps at 200 lines with a Show N more lines row", () => {
    const changes: ChangeEntry[] = [];
    for (let i = 0; i < 500; i++) {
      changes.push(["+", `shape_args.tile-${i}`, null, { rle: "A" }]);
    }
    const lines = diffLines(changes);
    expect(lines.length).toBe(201);
    expect(lines[200].kind).toBe("more");
    expect(lines[200].text).toContain("more lines");
  });

  it("leaves commas inside strings untouched", () => {
    const lines = text([["+", "category", null, "1,000"]]);
    expect(lines).toContain('+category: "1,000"');
  });

  it('leaves strings containing ," or ,[ untouched', () => {
    const value = 'a,"b,[c';
    const lines = text([["+", "category", null, value]]);
    expect(lines).toContain('+category: "a,\\"b,[c"');
  });

  it("formats arrays of numbers and nested point arrays as before", () => {
    const lines = text([
      [
        "+",
        "points",
        null,
        [
          [0.7, 0.52],
          [0.78, 0.67],
        ],
      ],
    ]);
    expect(lines).toContain("+points: [[0.7, 0.52], [0.78, 0.67]]");
  });

  it("formats an inline object as before", () => {
    const lines = text([["+", "meta", null, {}]]);
    expect(lines).toContain("+meta: {}");
  });

  it("cuts a single value longer than 2 KB and marks the line truncated", () => {
    const big = "x".repeat(3000);
    const lines = diffLines([["+", "category", null, big]]);
    const line = lines.find((l) => l.sign === "+");
    expect(line).toBeDefined();
    expect(line!.truncated).toBe(true);
    expect(line!.text.length).toBeLessThan(2200);
    expect(line!.text).not.toContain("(Show full value)");
  });

  it("prints the same value in full with the fullValues option", () => {
    const big = "x".repeat(3000);
    const lines = diffLines([["+", "category", null, big]], MAX_LINES, { fullValues: true });
    const line = lines.find((l) => l.sign === "+");
    expect(line).toBeDefined();
    expect(line!.truncated).toBeFalsy();
    expect(line!.text).toBe(`category: "${big}"`);
  });

  it("aligns array item attributes under the dash content", () => {
    const lines = text([
      [
        "+",
        "shape_args.frames",
        null,
        [
          { frame: 1, points: [[0, 0]] },
          { frame: 2, points: [[1, 1]] },
        ],
      ],
    ]);
    expect(lines).toContain("+  frames:");
    expect(lines).toContain("+    - frame: 1");
    expect(lines).toContain("+      points: [[0, 0]]");
    expect(lines).toContain("+    - frame: 2");
    expect(lines).toContain("+      points: [[1, 1]]");
  });
});

describe("firstFrame", () => {
  it("finds the first frame in a row's paths", () => {
    expect(firstFrame([["~", "shape_args.frames[frame=57].points", [], []]])).toBe(57);
    expect(firstFrame([["~", "category", "a", "b"]])).toBeNull();
  });

  it("skips malformed rows", () => {
    expect(firstFrame(["junk", ["~", "shape_args.frames[frame=9].points", [], []]] as unknown as ChangeEntry[])).toBe(9);
  });
});

describe("versionChangeLabel", () => {
  const versions = {
    v2: { version: 2, owner: "template" as const, template_name: "Vehicles" },
    v3: { version: 3, owner: "dataset" as const, template_name: null },
  };

  it("names a template version", () => {
    expect(versionChangeLabel("v2", versions)).toBe("Vehicles v2");
  });

  it("labels a dataset-owned version", () => {
    expect(versionChangeLabel("v3", versions)).toBe("Dataset config v3");
  });

  it("falls back to 'none' for null and the short id for a missing version", () => {
    expect(versionChangeLabel(null, versions)).toBe("none");
    expect(versionChangeLabel("", versions)).toBe("none");
    expect(versionChangeLabel("0123456789abcdef", versions)).toBe("01234567");
  });
});

describe("diffLines label-config and malformed rows", () => {
  const versions = {
    v1: { version: 2, owner: "template" as const, template_name: "Vehicles" },
    v2: { version: 3, owner: "template" as const, template_name: "Vehicles" },
  };

  it("renders a label_config_version_id change as one readable line", () => {
    const lines = diffLines([["~", "label_config_version_id", "v1", "v2"]], MAX_LINES, { versions });
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toBe("Label configuration: Vehicles v2 → Vehicles v3");
    expect(lines[0].kind).toBe("ctx");
  });

  it("labels a null side and a missing version", () => {
    const lines = diffLines([["~", "label_config_version_id", null, "gone-1234567890"]], MAX_LINES, { versions });
    expect(lines[0].text).toBe("Label configuration: none → gone-123");
  });

  it("skips a flat (unwrapped) row instead of throwing", () => {
    const flat = ["~", "label_config_version_id", "old", "new"] as unknown as ChangeEntry[];
    expect(diffLines(flat)).toEqual([]);
  });

  it("skips malformed rows but keeps well-formed ones", () => {
    const changes = ["junk", ["+", "category", null, "car"], 42] as unknown as ChangeEntry[];
    const lines = diffLines(changes);
    expect(lines.map((l) => l.text)).toEqual(['category: "car"']);
    expect(lines.map((l) => l.sign)).toEqual(["+"]);
  });
});

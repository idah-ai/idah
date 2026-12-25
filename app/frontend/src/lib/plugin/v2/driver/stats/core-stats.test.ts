// ---------------------------------------------------------------------------
// core-stats.test.ts — core entry stats count only live annotations and
// exclude plugin-declared system shapes (e.g. idah-image's "done-area").
//
// The label-config rows live in the "Object" (annotation) section, right after
// "Total": "With errors", one row per non-zero issue code, then "Unchecked".
// ---------------------------------------------------------------------------

import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeCoreStats, systemShapeKeys } from "./core-stats";
import type { IIdahDriverV2, IAnnotationRecord, IStatEntry } from "../../types";

const { modalitiesMock } = vi.hoisted(() => ({ modalitiesMock: vi.fn() }));

vi.mock("@/data/model/setting/plugin/record", () => ({
  pluginsBackendDataSource: { modalities: modalitiesMock },
}));

function makeRecord(overrides: Partial<IAnnotationRecord> = {}): IAnnotationRecord {
  return {
    id: "ann-1",
    shape_type: "idah-video:bounding-box",
    shape_args: { start: 1, end: 10 },
    category: "vehicles/car",
    properties: {},
    metadata: {},
    created_at: new Date("2026-01-01T00:00:00Z"),
    updated_at: new Date("2026-01-01T00:00:00Z"),
    version: 1,
    ...overrides,
  };
}

function makeDriver(annotations: IAnnotationRecord[]): IIdahDriverV2 {
  return {
    annotations: {
      fetch: vi.fn().mockResolvedValue(annotations),
    },
    config: {
      "idah-video:bounding-box": { values: [{ id: "vehicles/car" }, { id: "vehicles/truck" }] },
    },
  } as unknown as IIdahDriverV2;
}

/** The label-config rows of the annotation section, in display order. */
function labelConfigRows(stats: IStatEntry[]): IStatEntry[] {
  return stats.filter((s) => s.section === "annotation" && s.key.startsWith("label_config_issue."));
}

describe("systemShapeKeys", () => {
  it("builds modality_id:shape_name keys from the modalities data", () => {
    const keys = systemShapeKeys({
      "idah-image": {
        label: "Image",
        description: null,
        system_shapes: { "done-area": { label: "Done Area" } },
      },
      "idah-video": { label: "Video", description: null },
    });

    expect([...keys]).toEqual(["idah-image:done-area"]);
  });

  it("returns an empty set when no modality declares system_shapes", () => {
    const keys = systemShapeKeys({ "idah-video": { label: "Video", description: null } });
    expect(keys.size).toBe(0);
  });
});

describe("computeCoreStats", () => {
  beforeEach(() => {
    modalitiesMock.mockResolvedValue({ modalities: {}, plugins: {} });
  });

  it("counts only live annotations, ignoring tombstones", async () => {
    const live = makeRecord({ id: "live-1", category: "vehicles/car" });
    const tomb = makeRecord({ id: "tomb-1", category: "vehicles/truck", deleted_at: new Date("2026-01-02T00:00:00Z") });
    const driver = makeDriver([live, tomb]);

    const stats = await computeCoreStats(driver);

    const total = stats.find((s) => s.key === "annotation.count");
    expect(total?.value).toBe("1");

    const car = stats.find((s) => s.key === "category.vehicles/car.count");
    const truck = stats.find((s) => s.key === "category.vehicles/truck.count");
    expect(car?.value).toBe("1");
    expect(truck?.value).toBe("0");
  });

  it("excludes system-shape annotations from every count", async () => {
    modalitiesMock.mockResolvedValue({
      modalities: {
        "idah-image": {
          label: "Image",
          description: null,
          system_shapes: { "done-area": { label: "Done Area" } },
        },
      },
      plugins: {},
    });

    const doneArea = makeRecord({ id: "done-1", shape_type: "idah-image:done-area", category: "done_area" });
    const box = makeRecord({ id: "box-1", category: "vehicles/car" });
    const driver = makeDriver([doneArea, box]);

    const stats = await computeCoreStats(driver);

    expect(stats.find((s) => s.key === "annotation.count")?.value).toBe("1");
    expect(stats.find((s) => s.key === "shape.done-area.count")).toBeUndefined();
    expect(stats.find((s) => s.key === "category.done_area.count")).toBeUndefined();
    expect(stats.find((s) => s.key === "shape.bounding-box.count")?.value).toBe("1");
    // The system shape is not counted as unchecked either.
    expect(stats.find((s) => s.key === "label_config_issue.unchecked.count")?.value).toBe("1");
  });

  it("reports 0 annotations when only system-shape annotations are present", async () => {
    modalitiesMock.mockResolvedValue({
      modalities: {
        "idah-image": {
          label: "Image",
          description: null,
          system_shapes: { "done-area": { label: "Done Area" } },
        },
      },
      plugins: {},
    });

    const doneArea = makeRecord({ id: "done-1", shape_type: "idah-image:done-area", category: "done_area" });
    const driver = makeDriver([doneArea]);

    const stats = await computeCoreStats(driver);

    expect(stats.find((s) => s.key === "annotation.count")?.value).toBe("0");
  });

  it("emits no label-config row when there are no issues", async () => {
    const current = "v2";
    const clean = makeRecord({ id: "c1", label_config_has_errors: false, label_config_checked_version_id: current });
    const driver = {
      ...makeDriver([clean]),
      dataset: { id: "d", name: "d", modality: "idah-video", label_config_version_id: current },
    } as unknown as IIdahDriverV2;

    const stats = await computeCoreStats(driver);

    expect(labelConfigRows(stats)).toEqual([]);
    // "Total" always shows.
    expect(stats.find((s) => s.key === "annotation.count")?.label).toBe("Total");
  });

  it("shows only 'With errors' and the code row for a single unknown_category issue", async () => {
    const current = "v2";
    const errored = makeRecord({
      id: "e1",
      label_config_has_errors: true,
      label_config_checked_version_id: current,
      label_config_issues: [{ code: "unknown_category", severity: "error" }],
    });
    const driver = {
      ...makeDriver([errored]),
      dataset: { id: "d", name: "d", modality: "idah-video", label_config_version_id: current },
    } as unknown as IIdahDriverV2;

    const stats = await computeCoreStats(driver);

    expect(labelConfigRows(stats).map((s) => [s.key, s.label, s.value])).toEqual([
      ["label_config_issue.count", "With errors", "1"],
      ["label_config_issue.unknown_category.count", "Label not found", "1"],
    ]);
  });

  it("orders the label-config rows: With errors, codes, then Unchecked", async () => {
    const current = "v2";
    const errored = makeRecord({
      id: "e1",
      label_config_has_errors: true,
      label_config_checked_version_id: current,
      label_config_issues: [
        { code: "unknown_category", severity: "error" },
        { code: "hidden_value", severity: "warning" },
      ],
    });
    const warned = makeRecord({
      id: "w1",
      label_config_has_errors: false,
      label_config_checked_version_id: current,
      label_config_issues: [{ code: "hidden_value", severity: "warning" }],
    });
    const stale = makeRecord({
      id: "u1",
      label_config_has_errors: true,
      label_config_checked_version_id: "v1",
      label_config_issues: [{ code: "unknown_tool", severity: "error" }],
    });
    const driver = {
      ...makeDriver([errored, warned, stale]),
      dataset: { id: "d", name: "d", modality: "idah-video", label_config_version_id: current },
    } as unknown as IIdahDriverV2;

    const stats = await computeCoreStats(driver);

    // Errors flag the annotation; warnings do not.
    expect(stats.find((s) => s.key === "label_config_issue.count")?.value).toBe("2");
    // Per-code counts include warnings.
    expect(stats.find((s) => s.key === "label_config_issue.unknown_category.count")?.value).toBe("1");
    expect(stats.find((s) => s.key === "label_config_issue.unknown_tool.count")?.value).toBe("1");
    expect(stats.find((s) => s.key === "label_config_issue.hidden_value.count")?.value).toBe("2");
    // Only the annotation checked against another version is unchecked.
    expect(stats.find((s) => s.key === "label_config_issue.unchecked.count")?.value).toBe("1");

    // Display order: With errors, the codes (in the validator's order), Unchecked last.
    expect(labelConfigRows(stats).map((s) => s.label)).toEqual([
      "With errors",
      "Unknown tool",
      "Label not found",
      "Hidden value (warning)",
      "Unchecked",
    ]);
  });
});

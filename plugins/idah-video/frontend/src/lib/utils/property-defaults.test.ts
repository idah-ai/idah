import { describe, expect, it } from "vitest";

import type { IConfigProperty } from "$idah/v2/types";
import { withPropertyDefaults } from "./property-defaults";

const occlusion: IConfigProperty = {
  id: "occlusion",
  label: "Occlusion",
  type: "single-select",
  description: "",
  required: true,
  visibility: true,
  format: {
    default_option_id: "none",
    options: [
      { id: "none", label: "None" },
      { id: "partial", label: "Partial" },
    ],
  },
};

function config(properties: IConfigProperty[]) {
  return { getFilteredConfig: () => ({ values: [], properties }) };
}

describe("new annotation property defaults", () => {
  it("fills the configured option while leaving explicit selections and clears intact", () => {
    const driver = config([occlusion]);
    expect(withPropertyDefaults(driver, "box", "car")).toEqual({ occlusion: "none" });
    expect(withPropertyDefaults(driver, "box", "car", { occlusion: "partial" })).toEqual({ occlusion: "partial" });
    expect(withPropertyDefaults(driver, "box", "car", { occlusion: undefined })).toEqual({ occlusion: undefined });
  });

  it("ignores absent, stale, and non-Single Select defaults", () => {
    expect(
      withPropertyDefaults(
        config([
          { ...occlusion, format: { options: occlusion.format.options } },
          { ...occlusion, id: "stale", format: { ...occlusion.format, default_option_id: "deleted" } },
          { ...occlusion, id: "multi", type: "multi-select" },
        ]),
        "box",
        "car",
      ),
    ).toEqual({});
  });

  it("uses the draft category and properties to evaluate visibility", () => {
    const detail = { ...occlusion, id: "detail" };
    const driver = {
      getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => ({
        values: [],
        properties:
          draft.category === "car"
            ? (draft.properties as Record<string, unknown>).occlusion === "none"
              ? [occlusion, detail]
              : [occlusion]
            : [],
      }),
    };
    expect(withPropertyDefaults(driver, "box", "person")).toEqual({});
    expect(withPropertyDefaults(driver, "box", "car")).toEqual({ occlusion: "none", detail: "none" });
    expect(withPropertyDefaults(driver, "box", "car", { occlusion: "partial" })).toEqual({ occlusion: "partial" });
  });

  it("drops a seeded value if another default hides its property", () => {
    const detail = { ...occlusion, id: "detail" };
    const driver = {
      getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => ({
        values: [],
        properties:
          (draft.properties as Record<string, unknown>).occlusion === "none" ? [occlusion] : [occlusion, detail],
      }),
    };
    expect(withPropertyDefaults(driver, "box", "car")).toEqual({ occlusion: "none" });
    expect(withPropertyDefaults(driver, "box", "car", { detail: "partial" })).toEqual({
      occlusion: "none",
      detail: "partial",
    });
  });

  it("seeds a field revealed by the removal of a hidden default", () => {
    const hidden = { ...occlusion, id: "hidden" };
    const revealed = { ...occlusion, id: "revealed" };
    const driver = {
      getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => {
        const properties = draft.properties as Record<string, unknown>;
        return {
          values: [],
          properties: [
            occlusion,
            ...(!properties.occlusion ? [hidden] : []),
            ...(properties.occlusion && !properties.hidden ? [revealed] : []),
          ],
        };
      },
    };

    expect(withPropertyDefaults(driver, "box", "car")).toEqual({ occlusion: "none", revealed: "none" });
  });

  it("uses only explicit input when visibility causes a default to oscillate", () => {
    const driver = {
      getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => ({
        values: [],
        properties: (draft.properties as Record<string, unknown>).occlusion ? [] : [occlusion],
      }),
    };
    const input = { detail: "explicit" };
    expect(withPropertyDefaults(driver, "box", "car", input)).toEqual(input);
  });
});

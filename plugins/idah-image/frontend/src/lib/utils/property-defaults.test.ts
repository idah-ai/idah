import { describe, expect, it } from "vitest";

import type { IConfigProperty, IIdahDriverV2 } from "$idah/v2/types";
import { createPropertyDraft, updatePropertyDraft, withPropertyDefaults } from "./property-defaults";
import { cleanProperties } from "./clean-properties";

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

describe("draft property input", () => {
  const driver = {
    getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => ({
      values: [],
      properties: [
        occlusion,
        {
          ...occlusion,
          id: "detail",
          format: { ...occlusion.format, default_option_id: draft.category === "car" ? "none" : "partial" },
        },
      ],
    }),
  };

  it("keeps an explicitly cleared field empty when applying defaults", () => {
    const draft = updatePropertyDraft(driver, "box", "car", createPropertyDraft().input);
    const cleared = updatePropertyDraft(driver, "box", "car", draft.input, { detail: "none" }, "occlusion");

    expect(cleared.properties).toStrictEqual({ occlusion: undefined, detail: "none" });
  });

  it("keeps an explicit pick and recalculates untouched defaults on a category change", () => {
    const draft = updatePropertyDraft(driver, "box", "car", createPropertyDraft().input);
    const picked = updatePropertyDraft(
      driver,
      "box",
      "car",
      draft.input,
      { ...draft.properties, occlusion: "partial" },
      "occlusion",
    );
    const recategorized = updatePropertyDraft(driver, "box", "truck", picked.input, picked.properties);

    expect(recategorized.properties).toStrictEqual({ occlusion: "partial", detail: "partial" });
  });

  it("restores defaults in a fresh draft after the previous draft is discarded", () => {
    const draft = updatePropertyDraft(driver, "box", "car", createPropertyDraft().input, {}, "occlusion");
    const freshDraft = createPropertyDraft();
    const restarted = updatePropertyDraft(driver, "box", "car", freshDraft.input);

    expect(draft.properties).toStrictEqual({ occlusion: undefined, detail: "none" });
    expect(freshDraft.properties).toStrictEqual({});
    expect(restarted.properties).toStrictEqual({ occlusion: "none", detail: "none" });
  });
});

describe("draft defaults survive cleaning", () => {
  // onEditValue seeds defaults (updatePropertyDraft) and then drops the values
  // the configuration no longer has (cleanProperties). A default is a valid
  // value, so cleaning keeps it; a value the chosen category hides is dropped.
  const hidden = { ...occlusion, id: "hidden" };
  const driver = {
    config: { box: { values: [], properties: [occlusion, hidden] } },
    getFilteredConfig: (_shape: string, draft: Record<string, unknown>) => ({
      values: [],
      properties: (draft.properties as Record<string, unknown>).hidden ? [occlusion] : [occlusion, hidden],
    }),
  };

  it("keeps the default and drops the value the chosen category hides", () => {
    const draft = updatePropertyDraft(driver, "box", "car", { hidden: "partial" });
    const cleaned = cleanProperties(driver as unknown as IIdahDriverV2, "box", "car", draft.properties);

    expect(draft.properties).toEqual({ hidden: "partial", occlusion: "none" });
    expect(cleaned.properties).toEqual({ occlusion: "none" });
    expect(cleaned.removed).toEqual([{ id: "hidden", reason: "hidden_value" }]);
  });
});

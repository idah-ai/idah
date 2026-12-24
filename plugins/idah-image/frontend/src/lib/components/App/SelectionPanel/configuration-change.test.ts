// ---------------------------------------------------------------------------
// configuration-change.test.ts — the panel opens and edits after a config change.
// ---------------------------------------------------------------------------
//
// The user tests the panels by hand, so there is no DOM harness here. This pins
// the two pure helpers the panel reads through, for each configuration change
// from the plan: valueForProperty (a stale value is shown as unset instead of
// throwing) and cleanProperties (an edit drops the stale value, so the
// annotation can be saved). Where the tool still exists, the cleaned state
// passes the required gate.

import { describe, expect, it } from "vitest";

import type { ASTNode, IConfig, IConfigProperty, IIdahDriverV2 } from "$idah/v2/types";
import { cleanProperties } from "$lib/utils/clean-properties";
import { requiredFullfilled, valueForProperty } from "./index";
import { AstProcessor, objectVariables } from "../../../../routes/mock/ast-evaluator";

const TOOL = "idah-image:bounding-box";

function prop(
  id: string,
  type: IConfigProperty["type"],
  extra: Partial<IConfigProperty> = {},
): IConfigProperty {
  return { id, label: id, description: "", type, required: false, visibility: true, format: {}, ...extra };
}

function config(properties: IConfigProperty[]): IConfig {
  return { [TOOL]: { values: [{ id: "cat", label: "Cat", color: null, text_color: null }], properties } };
}

/** A driver whose getFilteredConfig mirrors the host's (visibility via the AST evaluator). */
function driver(config: IConfig): IIdahDriverV2 {
  return {
    config,
    getFilteredConfig(shapeType: string, value: Record<string, unknown>) {
      const raw = config[shapeType];
      if (!raw) return undefined;
      const ast = new AstProcessor(new Map(objectVariables(value)));
      return {
        values: raw.values,
        properties: raw.properties.filter((property) => {
          if (typeof property.visibility === "boolean") return property.visibility;
          return ast.processAST(property.visibility as ASTNode);
        }),
      };
    },
  } as unknown as IIdahDriverV2;
}

function visible(d: IIdahDriverV2, properties: Record<string, unknown>): IConfigProperty[] {
  return d.getFilteredConfig(TOOL, { category: "cat", properties })?.properties ?? [];
}

/** The panel opens: the stale value is shown as unset (or kept when well-typed). */
function panelValue(d: IIdahDriverV2, id: string, value: unknown): unknown {
  const property = d.config[TOOL].properties.find((p) => p.id === id)!;
  return valueForProperty(value, property);
}

/** An edit drops the stale value and the cleaned state passes the required gate. */
function editAndSave(d: IIdahDriverV2, properties: Record<string, unknown>) {
  const { properties: cleaned, removed } = cleanProperties(d, TOOL, "cat", properties);
  expect(requiredFullfilled(cleaned, visible(d, cleaned))).toBe(true);
  return { cleaned, removed };
}

describe("a configuration change never breaks the panel", () => {
  it("text to single-select drops the stale text as an unknown option", () => {
    const d = driver(config([prop("p", "single-select", { format: { options: [{ id: "a", label: "A" }] } })]));
    // A string is well-typed for a single-select, so the panel shows it; it is
    // just no longer an option, so the edit drops it.
    expect(panelValue(d, "p", "abc")).toBe("abc");
    const { cleaned, removed } = editAndSave(d, { p: "abc" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "unknown_option" }]);
  });

  it("text to multi-select puts the stale text aside and drops it", () => {
    const d = driver(config([prop("p", "multi-select")]));
    expect(panelValue(d, "p", "abc")).toBeUndefined();
    const { cleaned, removed } = editAndSave(d, { p: "abc" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "type_mismatch" }]);
  });

  it("single-select to multi-select puts the stale id aside and drops it", () => {
    const d = driver(config([prop("p", "multi-select")]));
    expect(panelValue(d, "p", "a")).toBeUndefined();
    const { cleaned, removed } = editAndSave(d, { p: "a" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "type_mismatch" }]);
  });

  it("multi-select to single-select puts the stale array aside and drops it", () => {
    const d = driver(config([prop("p", "single-select", { format: { options: [{ id: "a", label: "A" }] } })]));
    expect(panelValue(d, "p", ["a"])).toBeUndefined();
    const { cleaned, removed } = editAndSave(d, { p: ["a"] });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "type_mismatch" }]);
  });

  it("integer to text puts the stale number aside and drops it", () => {
    const d = driver(config([prop("p", "text")]));
    expect(panelValue(d, "p", 5)).toBeUndefined();
    const { cleaned, removed } = editAndSave(d, { p: 5 });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "type_mismatch" }]);
  });

  it("boolean to single-select puts the stale boolean aside and drops it", () => {
    const d = driver(config([prop("p", "single-select", { format: { options: [{ id: "a", label: "A" }] } })]));
    expect(panelValue(d, "p", true)).toBeUndefined();
    const { cleaned, removed } = editAndSave(d, { p: true });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "type_mismatch" }]);
  });

  it("a removed or renamed option drops the stale id", () => {
    const d = driver(config([prop("p", "single-select", { format: { options: [{ id: "b", label: "B" }] } })]));
    expect(panelValue(d, "p", "a")).toBe("a");
    const { cleaned, removed } = editAndSave(d, { p: "a" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "unknown_option" }]);
  });

  it("a removed property drops its value", () => {
    const d = driver(config([prop("q", "text")]));
    const { cleaned, removed } = editAndSave(d, { p: "abc" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "unknown_property" }]);
  });

  it("a property hidden by a new visibility rule drops its value", () => {
    const hidden = prop("p", "text", {
      visibility: ["eq", [["get", ["category"]], "other"]] as unknown as IConfigProperty["visibility"],
    });
    const d = driver(config([hidden]));
    const { cleaned, removed } = editAndSave(d, { p: "abc" });
    expect(cleaned).toEqual({});
    expect(removed).toEqual([{ id: "p", reason: "hidden_value" }]);
  });

  it("a removed category leaves the properties clean and the panel open", () => {
    const d = driver(config([prop("p", "text")]));
    // cleanProperties does not touch the category; the properties still clean.
    const { properties: cleaned, removed } = cleanProperties(d, TOOL, "gone", { p: "abc" });
    expect(cleaned).toEqual({ p: "abc" });
    expect(removed).toEqual([]);
  });

  it("a removed tool leaves the input unchanged (nothing to compare with)", () => {
    const d = driver({});
    const { properties: cleaned, removed } = cleanProperties(d, TOOL, "cat", { p: "abc" });
    expect(cleaned).toEqual({ p: "abc" });
    expect(removed).toEqual([]);
  });

  it("a required flag added blocks the save until the value is filled", () => {
    const d = driver(config([prop("p", "text", { required: true })]));
    const { properties: cleaned } = cleanProperties(d, TOOL, "cat", {});
    expect(requiredFullfilled(cleaned, visible(d, cleaned))).toBe(false);
    expect(requiredFullfilled({ p: "abc" }, visible(d, { p: "abc" }))).toBe(true);
  });

  it("a narrowed minimum or maximum blocks the save until the value is fixed", () => {
    const d = driver(config([prop("p", "integer", { required: true, format: { minimum: 0, maximum: 3 } })]));
    const { properties: cleaned } = cleanProperties(d, TOOL, "cat", { p: 5 });
    // Out of range is not a type mismatch, so the value is kept and the save is
    // blocked until the annotator fixes it.
    expect(cleaned).toEqual({ p: 5 });
    expect(requiredFullfilled(cleaned, visible(d, cleaned))).toBe(false);
    expect(requiredFullfilled({ p: 2 }, visible(d, { p: 2 }))).toBe(true);
  });
});

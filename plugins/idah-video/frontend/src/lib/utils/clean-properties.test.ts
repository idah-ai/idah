// ---------------------------------------------------------------------------
// clean-properties.test.ts — shared clean cases
// ---------------------------------------------------------------------------
//
// Runs the `clean` cases from common/data/label_config_cases.json against this
// plugin's cleanProperties. The same file is read by the dataset service RSpec
// suite and by the other plugin's suite, so the two copies can't drift. The fake
// driver mirrors the host's getFilteredConfig (visibility via the AST evaluator).

import { describe, expect, it } from "vitest";

import type { ASTNode, IConfig, IConfigProperty, IIdahDriverV2 } from "$idah/v2/types";
import { cleanNoticeText, cleanProperties } from "./clean-properties";
import { AstProcessor, objectVariables } from "../../routes/mock/ast-evaluator";

import casesJson from "../../../../../../common/data/label_config_cases.json";

interface CleanCase {
  name: string;
  config: IConfig;
  shape_type: string;
  category: string;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
  removed: Array<{ id: string; reason: string }>;
}

const cases = casesJson as unknown as { clean: CleanCase[] };

/** A driver whose getFilteredConfig mirrors the host's. */
function fakeDriver(config: IConfig): IIdahDriverV2 {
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

describe("label-config shared clean cases", () => {
  it.each(cases.clean.map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    const result = cleanProperties(fakeDriver(testCase.config), testCase.shape_type, testCase.category, testCase.input);

    expect(result.properties).toEqual(testCase.expected);
    expect(result.removed).toEqual(testCase.removed);
  });
});

describe("cleanNoticeText", () => {
  const properties: IConfigProperty[] = [
    { id: "color", label: "Color", description: "", type: "text", required: false, visibility: true, format: {} },
    { id: "size", label: "Size", description: "", type: "integer", required: false, visibility: true, format: {} },
  ];

  it("returns undefined when nothing was removed", () => {
    expect(cleanNoticeText([], properties)).toBeUndefined();
  });

  it("names the removed values by their label", () => {
    expect(
      cleanNoticeText(
        [
          { id: "color", reason: "unknown_option" },
          { id: "size", reason: "type_mismatch" },
        ],
        properties,
      ),
    ).toBe("Removed 2 values no longer in the configuration: Color, Size");
  });

  it("uses the singular and falls back to the id for an unknown property", () => {
    expect(cleanNoticeText([{ id: "gone", reason: "unknown_property" }], properties)).toBe(
      "Removed 1 value no longer in the configuration: gone",
    );
  });
});

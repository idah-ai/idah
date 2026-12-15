// ---------------------------------------------------------------------------
// ast-evaluator.test.ts — shared visibility cases
// ---------------------------------------------------------------------------
//
// Runs the `visibility` cases from common/data/label_config_cases.json against
// the AST evaluator. The same file is read by the dataset service RSpec suite
// and by label-config-check.test.ts. Cases that pin a known quirk are reported
// as a warning so the list stays visible.

import { describe, expect, it } from "vitest";

import type { ASTNode } from "../types";
import { AstProcessor, objectVariables } from "./ast-evaluator";

import casesJson from "../../../../../../../common/data/label_config_cases.json";

interface VisibilityCase {
  name: string;
  expression: ASTNode;
  value: Record<string, unknown>;
  expected: boolean;
  quirk?: string;
  server_only?: boolean;
}

const cases = casesJson as unknown as { visibility: VisibilityCase[] };

describe("ast-evaluator shared visibility cases", () => {
  it.each(cases.visibility.map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    const processor = new AstProcessor(new Map(objectVariables(testCase.value)));
    expect(processor.processAST(testCase.expression)).toBe(testCase.expected);

    if (testCase.quirk) console.warn(`[QUIRK] ${testCase.quirk}: ${testCase.name}`);
  });
});

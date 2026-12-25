// ---------------------------------------------------------------------------
// label-config-cases.test.ts — shared required / format cases
// ---------------------------------------------------------------------------
//
// Runs the `required` and `format` cases from common/data/label_config_cases.json
// against this plugin's checks. The same file is read by the dataset service
// RSpec suite and by the ast-evaluator vitest spec. Cases that pin a known quirk
// are reported as a warning so the list stays visible; `server_only` cases are
// skipped (the frontend does not check config-level unknowns). No case throws:
// a wrong-typed value fails the type gate before any per-key validator runs.

import { describe, expect, it } from "vitest";

import type { IConfigProperty } from "$idah/v2/types";
import { conformToformat, requiredFullfilled } from "./index";

import casesJson from "../../../../../../../../common/data/label_config_cases.json";

interface RequiredCase {
  name: string;
  value: Record<string, unknown>;
  properties: IConfigProperty[];
  expected: boolean;
  quirk?: string;
  server_only?: boolean;
}

interface FormatCase {
  name: string;
  value: string | number | string[] | boolean;
  property: IConfigProperty;
  expected: boolean;
  quirk?: string;
  server_only?: boolean;
}

const cases = casesJson as unknown as {
  required: RequiredCase[];
  format: FormatCase[];
};

describe("label-config shared required cases", () => {
  it.each(cases.required.filter((c) => !c.server_only).map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    expect(requiredFullfilled(testCase.value, testCase.properties)).toBe(testCase.expected);

    if (testCase.quirk) console.warn(`[QUIRK] ${testCase.quirk}: ${testCase.name}`);
  });
});

describe("label-config shared format cases", () => {
  it.each(cases.format.filter((c) => !c.server_only).map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    expect(conformToformat(testCase.value, testCase.property)).toBe(testCase.expected);

    if (testCase.quirk) console.warn(`[QUIRK] ${testCase.quirk}: ${testCase.name}`);
  });
});

// ---------------------------------------------------------------------------
// label-config-check.test.ts — shared required / format cases
// ---------------------------------------------------------------------------
//
// Runs the `required` and `format` cases from common/data/label_config_cases.json
// against the host module. The same file is read by the dataset service RSpec
// suite and by ast-evaluator.test.ts. Cases that pin a known quirk are reported
// as a warning so the list stays visible; `server_only` cases are skipped (the
// frontend does not check types or config-level unknowns).

import { describe, expect, it } from "vitest";

import type { IConfigProperty } from "../types";
import { conformToformat, requiredFullfilled } from "./label-config-check";

import casesJson from "../../../../../../../common/data/label_config_cases.json";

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

describe("label-config-check shared required cases", () => {
  it.each(cases.required.filter((c) => !c.server_only).map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    expect(requiredFullfilled(testCase.value, testCase.properties)).toBe(testCase.expected);

    if (testCase.quirk) console.warn(`[QUIRK] ${testCase.quirk}: ${testCase.name}`);
  });
});

describe("label-config-check shared format cases", () => {
  it.each(cases.format.filter((c) => !c.server_only).map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    expect(conformToformat(testCase.value, testCase.property)).toBe(testCase.expected);

    if (testCase.quirk) console.warn(`[QUIRK] ${testCase.quirk}: ${testCase.name}`);
  });
});

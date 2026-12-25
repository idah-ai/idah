// ---------------------------------------------------------------------------
// label-config-issue-message.test.ts — shared message cases
// ---------------------------------------------------------------------------
//
// Runs the `messages` cases from common/data/label_config_cases.json against
// issueMessage, plus the grouping helper. Plain Node: the driver is a small
// stand-in whose getFilteredConfig mirrors the host's (visibility via the AST
// evaluator). No case throws.

import { describe, expect, it } from "vitest";

import type { ASTNode, IAnnotationRecord, IConfig, IIdahDriverV2, ILabelConfigIssue } from "$idah/v2/types";
import { groupIssueMessages, issueMessage, issueMessages } from "$lib/utils/label-config-issue-message";
import { AstProcessor, objectVariables } from "../../routes/mock/ast-evaluator";

import casesJson from "../../../../../../common/data/label_config_cases.json";

interface MessageCase {
  name: string;
  annotation: { shape_type: string; category: string; properties: Record<string, unknown> };
  config: IConfig;
  issue: ILabelConfigIssue;
  expected: string;
}

const cases = casesJson as unknown as { messages: MessageCase[] };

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

describe("label-config shared message cases", () => {
  it.each(cases.messages.map((c) => [c.name, c] as const))("%s", (_name, testCase) => {
    const d = driver(testCase.config);
    expect(issueMessage(testCase.issue, testCase.annotation as unknown as IAnnotationRecord, d)).toBe(
      testCase.expected,
    );
  });
});

describe("groupIssueMessages", () => {
  const config: IConfig = {
    "t:box": {
      values: [{ id: "a", label: "A", color: null, text_color: null }],
      properties: [
        { id: "p", label: "Count", description: "", type: "integer", required: false, visibility: true, format: {} },
        { id: "q", label: "Note", description: "", type: "text", required: false, visibility: true, format: {} },
      ],
    },
  };

  function annotation(issues: ILabelConfigIssue[]): IAnnotationRecord {
    return { id: "x", shape_type: "t:box", shape_args: {}, category: "a", properties: { p: "abc", q: 1 }, label_config_issues: issues };
  }

  it("groups by code, errors first then warnings, one line per issue", () => {
    const d = driver(config);
    const groups = groupIssueMessages(
      [
        annotation([
          { code: "hidden_value", severity: "warning", path: "properties.q" },
          { code: "type_mismatch", severity: "error", path: "properties.p" },
          { code: "type_mismatch", severity: "error", path: "properties.q" },
        ]),
      ],
      d,
    );

    expect(groups.map((group) => group.label)).toEqual(["Wrong value type", "Hidden value (warning)"]);
    // Two type mismatches on different properties stay two lines.
    expect(groups[0].messages).toEqual([
      "Count: wrong value type (expected a whole number, got text)",
      "Note: wrong value type (expected text, got a number)",
    ]);
  });

  it("merges identical lines and never throws on a record without the new fields", () => {
    const d = driver(config);
    const groups = groupIssueMessages(
      [
        annotation([{ code: "type_mismatch", severity: "error", path: "properties.p" }]),
        annotation([{ code: "type_mismatch", severity: "error", path: "properties.p" }]),
      ],
      d,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].messages).toEqual(["Count: wrong value type (expected a whole number, got text)"]);

    expect(groupIssueMessages([{ id: "y", shape_type: "t:box", shape_args: {}, category: "a" }], d)).toEqual([]);
  });
});

describe("issueMessages", () => {
  const config: IConfig = {
    "t:box": {
      values: [{ id: "a", label: "A", color: null, text_color: null }],
      properties: [
        { id: "p", label: "Count", description: "", type: "integer", required: false, visibility: true, format: {} },
        { id: "q", label: "Note", description: "", type: "text", required: false, visibility: true, format: {} },
      ],
    },
  };

  function annotation(issues: ILabelConfigIssue[]): IAnnotationRecord {
    return { id: "x", shape_type: "t:box", shape_args: {}, category: "a", properties: { p: "abc", q: 1 }, label_config_issues: issues };
  }

  it("flattens the groups into one list, errors first then warnings", () => {
    const d = driver(config);
    const messages = issueMessages(
      [
        annotation([
          { code: "hidden_value", severity: "warning", path: "properties.q" },
          { code: "type_mismatch", severity: "error", path: "properties.p" },
          { code: "type_mismatch", severity: "error", path: "properties.q" },
        ]),
      ],
      d,
    );

    expect(messages).toEqual([
      "Count: wrong value type (expected a whole number, got text)",
      "Note: wrong value type (expected text, got a number)",
      "Hidden value (warning): Note",
    ]);
  });

  it("drops the warnings when errorsOnly is set", () => {
    const d = driver(config);
    const messages = issueMessages(
      [
        annotation([
          { code: "hidden_value", severity: "warning", path: "properties.q" },
          { code: "type_mismatch", severity: "error", path: "properties.p" },
        ]),
      ],
      d,
      { errorsOnly: true },
    );

    expect(messages).toEqual(["Count: wrong value type (expected a whole number, got text)"]);
  });

  it("merges identical lines and never throws on a record without the new fields", () => {
    const d = driver(config);
    const messages = issueMessages(
      [
        annotation([{ code: "type_mismatch", severity: "error", path: "properties.p" }]),
        annotation([{ code: "type_mismatch", severity: "error", path: "properties.p" }]),
      ],
      d,
    );
    expect(messages).toEqual(["Count: wrong value type (expected a whole number, got text)"]);

    expect(issueMessages([{ id: "y", shape_type: "t:box", shape_args: {}, category: "a" }], d)).toEqual([]);
  });
});

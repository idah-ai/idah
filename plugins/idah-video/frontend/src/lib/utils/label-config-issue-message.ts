// ---------------------------------------------------------------------------
// label-config-issue-message.ts — one readable line per stored check issue.
// ---------------------------------------------------------------------------
//
// The error icon and the annotation list item show the issues the server stored
// on an annotation (`label_config_issues`), each `{ code, severity, path }`. This
// module turns one issue into a sentence, reading the annotation and the
// configuration the plugin has loaded (the driver's `config` and
// `getFilteredConfig`). It never throws: when the stored value or the loaded
// configuration no longer explains the issue (it was checked against another
// version, say), it falls back to "<code label>: <label or id>".
//
// The wording is pinned by common/data/label_config_cases.json under `messages`;
// both plugins run the same table.

import type { IAnnotationRecord, IConfigProperty, IIdahDriverV2, ILabelConfigIssue } from "$idah/v2/types";
import { labelConfigIssueLabel } from "$lib/utils/label-config-issue-labels";
import { formatConformity, previousValueText, typeMatches } from "$lib/components/App/SelectionPanel";

/** How a property type reads in a "wrong value type" message. */
const EXPECTED_TYPE: Record<string, string> = {
  text: "text",
  integer: "a whole number",
  boolean: "yes/no",
  "single-select": "one option",
  "multi-select": "a list of options",
};

/** How a stored value reads in a "wrong value type" message. */
function describeValue(value: unknown): string {
  if (typeof value === "string") return "text";
  if (typeof value === "number") return "a number";
  if (typeof value === "boolean") return "yes/no";
  if (Array.isArray(value)) return "a list";
  return "an object";
}

/** The property id a `properties.<id>` path points at, or undefined. */
function propertyIdFromPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const prefix = "properties.";
  return path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
}

/** The property definition the loaded configuration still has for an id. */
function propertyFor(
  driver: IIdahDriverV2,
  annotation: IAnnotationRecord,
  id: string,
): IConfigProperty | undefined {
  return driver.config?.[annotation.shape_type]?.properties?.find((property) => property.id === id);
}

/** "3 characters" / "1 option", so a count reads naturally. */
function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * The generic message used when the specific one can't be built: the code's
 * label, then the property's label (or its id) or the annotation's category or
 * tool. Never throws.
 */
function fallbackMessage(issue: ILabelConfigIssue, annotation: IAnnotationRecord, driver: IIdahDriverV2): string {
  try {
    const label = labelConfigIssueLabel(issue.code);
    const id = propertyIdFromPath(issue.path);
    if (id) {
      const property = propertyFor(driver, annotation, id);
      return `${label}: ${property?.label ?? id}`;
    }
    if (issue.path === "category") return `${label}: ${annotation.category ?? ""}`;
    if (issue.path === "shape_type") return `${label}: ${annotation.shape_type ?? ""}`;
    return label;
  } catch {
    return labelConfigIssueLabel(issue.code);
  }
}

/**
 * The out-of-range sentence for a value that fails a bound or a step. Returns
 * undefined when the value now conforms (the issue is stale). Text reports its
 * length, a multi-select the number of options picked, an integer its value.
 */
function outOfRangeMessage(property: IConfigProperty, value: unknown): string | undefined {
  const format = property.format ?? {};
  const failed = new Set(formatConformity(value, property).map(([key]) => key));

  if (failed.has("minimum")) {
    const minimum = format.minimum ?? 0;
    if (property.type === "text") {
      return `${property.label}: ${plural((value as string).length, "character", "characters")}, minimum ${minimum}`;
    }
    if (property.type === "multi-select") {
      return `${property.label}: ${plural((value as string[]).length, "option", "options")}, minimum ${minimum}`;
    }
    return `${property.label}: ${previousValueText(value)} is below the minimum ${minimum}`;
  }

  if (failed.has("maximum")) {
    const maximum = format.maximum ?? format.options?.length ?? 0;
    if (property.type === "text") {
      return `${property.label}: ${plural((value as string).length, "character", "characters")}, maximum ${maximum}`;
    }
    if (property.type === "multi-select") {
      return `${property.label}: ${plural((value as string[]).length, "option", "options")}, maximum ${maximum}`;
    }
    return `${property.label}: ${previousValueText(value)} is above the maximum ${maximum}`;
  }

  if (failed.has("step")) {
    return `${property.label}: ${previousValueText(value)} is not a multiple of ${format.step ?? 1}`;
  }

  return undefined;
}

/** Build the specific message for an issue, or the fallback when it can't. */
function buildMessage(issue: ILabelConfigIssue, annotation: IAnnotationRecord, driver: IIdahDriverV2): string {
  const shapeType = annotation.shape_type;
  const id = propertyIdFromPath(issue.path);
  const property = id ? propertyFor(driver, annotation, id) : undefined;
  const properties = annotation.properties ?? {};
  const value = id ? properties[id] : undefined;

  switch (issue.code) {
    case "unknown_tool":
      return `Tool no longer in the configuration: "${shapeType}"`;

    case "unknown_category":
      return `Label "${annotation.category}" not found`;

    case "unknown_property":
      return `Unknown property "${id ?? ""}"`;

    case "type_mismatch": {
      if (!property || value == undefined || typeMatches(value, property.type)) {
        return fallbackMessage(issue, annotation, driver);
      }
      const expected = EXPECTED_TYPE[property.type] ?? property.type;
      return `${property.label}: wrong value type (expected ${expected}, got ${describeValue(value)})`;
    }

    case "unknown_option": {
      if (!property || value == undefined) return fallbackMessage(issue, annotation, driver);
      const optionIds = new Set((property.format?.options ?? []).map((option) => option.id));
      const values = Array.isArray(value) ? value : [value];
      const unknown = values.filter((item) => !optionIds.has(item as string));
      if (!unknown.length) return fallbackMessage(issue, annotation, driver);
      return `${property.label}: option ${unknown.map((item) => `"${item}"`).join(", ")} no longer exists`;
    }

    case "out_of_range": {
      if (!property || value == undefined) return fallbackMessage(issue, annotation, driver);
      return outOfRangeMessage(property, value) ?? fallbackMessage(issue, annotation, driver);
    }

    case "missing_required": {
      if (!property || !property.required || value != undefined) {
        return fallbackMessage(issue, annotation, driver);
      }
      return `${property.label} is required`;
    }

    case "hidden_value": {
      if (!property || value == undefined) return fallbackMessage(issue, annotation, driver);
      const filtered = driver.getFilteredConfig(shapeType, { category: annotation.category, properties });
      if (!filtered || filtered.properties.some((entry) => entry.id === id)) {
        return fallbackMessage(issue, annotation, driver);
      }
      return `${property.label} has a value but is hidden by the configuration (warning)`;
    }

    default:
      return fallbackMessage(issue, annotation, driver);
  }
}

/**
 * One readable line for a stored issue. Never throws: a value or configuration
 * that no longer explains the issue falls back to "<code label>: <label or id>".
 */
export function issueMessage(
  issue: ILabelConfigIssue,
  annotation: IAnnotationRecord,
  driver: IIdahDriverV2,
): string {
  try {
    return buildMessage(issue, annotation, driver);
  } catch {
    return fallbackMessage(issue, annotation, driver);
  }
}

/** One code's issues, ready to render as a titled list. */
export interface IssueMessageGroup {
  severity: ILabelConfigIssue["severity"];
  label: string;
  messages: string[];
}

/**
 * Group the stored issues of one or more annotations by code, errors first then
 * warnings, each issue on its own line (two issues of the same code on different
 * properties stay two lines; identical lines are merged). Never throws.
 */
export function groupIssueMessages(
  annotations: IAnnotationRecord[],
  driver: IIdahDriverV2,
): IssueMessageGroup[] {
  const groups = new Map<string, IssueMessageGroup>();

  for (const annotation of annotations) {
    for (const issue of annotation.label_config_issues ?? []) {
      let group = groups.get(issue.code);
      if (!group) {
        group = { severity: issue.severity, label: labelConfigIssueLabel(issue.code), messages: [] };
        groups.set(issue.code, group);
      }
      const message = issueMessage(issue, annotation, driver);
      if (!group.messages.includes(message)) group.messages.push(message);
    }
  }

  const rank: Record<string, number> = { error: 0, warning: 1 };
  return [...groups.values()].sort((a, b) => (rank[a.severity] ?? 0) - (rank[b.severity] ?? 0));
}

/**
 * The readable lines for one or more annotations as a flat list, errors first
 * then warnings, identical lines merged. `errorsOnly` drops the warnings. Never
 * throws.
 */
export function issueMessages(
  annotations: IAnnotationRecord[],
  driver: IIdahDriverV2,
  options: { errorsOnly?: boolean } = {},
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groupIssueMessages(annotations, driver)) {
    if (options.errorsOnly && group.severity !== "error") continue;
    for (const message of group.messages) {
      if (seen.has(message)) continue;
      seen.add(message);
      out.push(message);
    }
  }
  return out;
}

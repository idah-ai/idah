// ---------------------------------------------------------------------------
// label-config-issue-labels.ts — human-readable labels for the check codes.
// ---------------------------------------------------------------------------
//
// The display labels for the codes `AnnotationValidator` stores
// (label_config_issue.<code>.count), used by the error icon and the annotation
// list item. The wording is pinned by common/data/label_config_issue_labels.json;
// the test asserts this copy equals it. The host keeps its own copy for the
// stats modal.

/** The display label for each stored issue code. */
export const LABEL_CONFIG_ISSUE_LABELS: Record<string, string> = {
  unknown_tool: "Unknown tool",
  unknown_category: "Label not found",
  unknown_property: "Unknown property",
  type_mismatch: "Wrong value type",
  unknown_option: "Unknown option",
  out_of_range: "Out of range",
  missing_required: "Missing required value",
  hidden_value: "Hidden value (warning)",
};

/** The display label for an issue code; an unknown code falls back to the code. */
export function labelConfigIssueLabel(code: string): string {
  return LABEL_CONFIG_ISSUE_LABELS[code] ?? code;
}

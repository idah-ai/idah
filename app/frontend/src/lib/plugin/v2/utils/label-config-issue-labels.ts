// ---------------------------------------------------------------------------
// label-config-issue-labels.ts — human-readable labels for the check codes.
// ---------------------------------------------------------------------------
//
// The single source of the display labels for the codes `AnnotationValidator`
// stores (label_config_issue.<code>.count). Used by the entry-stats modal and,
// through the driver contract (`IIdahDriverV2#labelConfigIssueLabel`), by the
// plugins' error tooltips.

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

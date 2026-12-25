// ---------------------------------------------------------------------------
// write-response.ts — merge an annotation write response's check fields.
// ---------------------------------------------------------------------------
//
// Create and update responses carry the annotation's own label-config check
// result (the four read-only `label_config_*` fields). The tool writes them back
// into its cached record, so a fixed annotation stops showing as flagged without
// reopening the entry. Only those four fields are taken from a response — never
// the user's own fields (shape_args, category, properties, …). `write_shapes`
// responses carry none of them (only `dataset_label_config_version_id`), so the
// record is left as is.
// ---------------------------------------------------------------------------

import type { IAnnotationRecord } from "../../types";

/** The read-only label-config check fields a write response can carry. */
export interface LabelConfigCheckFields {
  label_config_version_id?: string | null;
  label_config_checked_version_id?: string | null;
  label_config_issues?: IAnnotationRecord["label_config_issues"];
  label_config_has_errors?: boolean | null;
}

const CHECK_FIELDS = [
  "label_config_version_id",
  "label_config_checked_version_id",
  "label_config_issues",
  "label_config_has_errors",
] as const;

/**
 * The check fields present on a write response (a flat record hash), or null
 * when it carries none — e.g. a `write_shapes` response.
 */
export function labelConfigCheckFieldsFromResponse(response: unknown): LabelConfigCheckFields | null {
  if (!response || typeof response !== "object") return null;
  const source = response as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let found = false;
  for (const field of CHECK_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(source, field)) {
      out[field] = source[field];
      found = true;
    }
  }
  return found ? (out as LabelConfigCheckFields) : null;
}

/**
 * A copy of `record` with only the check fields a response carries replaced.
 * A response without any check field (or a non-object one) returns the record
 * unchanged.
 */
export function mergeLabelConfigCheckFields<T extends IAnnotationRecord>(record: T, response: unknown): T {
  const fields = labelConfigCheckFieldsFromResponse(response);
  if (!fields) return record;
  return { ...record, ...fields };
}

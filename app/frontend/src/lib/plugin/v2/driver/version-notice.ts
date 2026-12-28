// ---------------------------------------------------------------------------
// version-notice.ts — "the label configuration changed under me" detection.
//
// Annotation write responses (create / update / write_shapes) carry the
// dataset's current label-config version as `dataset_label_config_version_id`
// (a computed field set by the server on write responses only; null elsewhere).
// When it differs from the version the tool loaded, the tool shows a reload
// notice. The tool handles versions no further than that.
// ---------------------------------------------------------------------------

/** Read `dataset_label_config_version_id` off a write response, if present. */
export function datasetVersionFromResponse(response: unknown): string | null {
  if (!response || typeof response !== "object") return null;
  const version = (response as { dataset_label_config_version_id?: unknown }).dataset_label_config_version_id;
  return typeof version === "string" && version.length > 0 ? version : null;
}

/**
 * Whether a write response's dataset version is newer than the one the tool
 * loaded. A response without a version (or the same one) is not a change.
 */
export function isVersionOutdated(loadedVersion: string | null | undefined, response: unknown): boolean {
  const version = datasetVersionFromResponse(response);
  return version !== null && version !== loadedVersion;
}

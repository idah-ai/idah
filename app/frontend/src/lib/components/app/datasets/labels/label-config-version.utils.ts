// Helpers shared by the labels page and the template screen: classifying the
// server's rejections and labelling the dataset's current version.

import { pluralizeUnit } from "@/utils/unit";

/** Server detail when a save's base version is no longer the owner's latest. */
export const STALE_BASE_DETAIL = "the version moved since it was loaded";
/** Server detail when an apply target's current version differs from the expected one. */
export const STALE_EXPECTED_DETAIL = "the dataset moved since the version was loaded";
/** Server detail when an apply targets a version that is no longer the latest. */
export const NOT_LATEST_DETAIL = "only the latest version can be applied";
/** Server detail when a config fails the schema. */
export const INVALID_CONFIG_DETAIL = "fix the config first";

/** The first error detail of a rejected request, or null. */
export function errorDetail(error: unknown): string | null {
  const errors = (error as { errors?: Array<{ detail?: string }> } | null)?.errors;
  return errors?.[0]?.detail ?? null;
}

/** A save or apply whose base / expected version is stale: the page must reload. */
export function isStaleError(error: unknown): boolean {
  const detail = errorDetail(error);
  return detail === STALE_BASE_DETAIL || detail === STALE_EXPECTED_DETAIL;
}

/** An apply rejected because a newer template version exists. */
export function isNotLatestError(error: unknown): boolean {
  return errorDetail(error) === NOT_LATEST_DETAIL;
}

/** A config that fails the schema ("fix the config first"). */
export function isInvalidConfigError(error: unknown): boolean {
  const detail = errorDetail(error);
  return detail !== null && detail.startsWith(INVALID_CONFIG_DETAIL);
}

/**
 * The schema errors carried by an invalid-config rejection. The server appends
 * them to the detail ("fix the config first: <error>; <error>"), so they can be
 * shown in the message. Empty when the error carries none.
 */
export function invalidConfigErrors(error: unknown): string[] {
  const detail = errorDetail(error);
  if (!detail || !detail.startsWith(INVALID_CONFIG_DETAIL)) return [];
  const rest = detail.slice(INVALID_CONFIG_DETAIL.length).replace(/^:\s*/, "").trim();
  return rest.length > 0
    ? rest
        .split(";")
        .map((e) => e.trim())
        .filter(Boolean)
    : [];
}

/** The parts of the dataset's current-version label, so the UI can render them as tags. */
export interface VersionParts {
  /** The owner kind: "Template" or "Dataset configuration". */
  kind: string;
  /** The template name, when the version is template-owned and readable. */
  name: string | null;
  /** The version number, or null when unknown. */
  number: number | null;
}

/** Split the dataset's current version into the parts shown as tags. */
export function versionParts(
  version: { label_config_version_owner: "template" | "dataset" | null; label_config_version_number: number | null },
  templateName: string | null,
): VersionParts {
  if (version.label_config_version_owner === "template") {
    return { kind: "Template", name: templateName, number: version.label_config_version_number };
  }
  return { kind: "Dataset configuration", name: null, number: version.label_config_version_number };
}

/** The label shown for the dataset's current version. */
export function versionLabel(
  version: { label_config_version_owner: "template" | "dataset" | null; label_config_version_number: number | null },
  templateName: string | null,
): string {
  const { kind, name, number } = versionParts(version, templateName);
  return name ? `${kind}: ${name} v${number}` : `${kind}: v${number}`;
}

/** The owner a versions list is showing: a shared template or the dataset itself. */
export type VersionSource = "template" | "dataset";

/**
 * The source of the versions shown for a dataset, from its current version's
 * owner. A dataset on a template shows the template's versions; one on its own
 * config shows its own. The two sources are never mixed.
 */
export function versionSource(owner: "template" | "dataset" | null): VersionSource {
  return owner === "template" ? "template" : "dataset";
}

/** The heading above a versions list. */
export function versionListHeading(source: VersionSource, templateName: string | null): string {
  if (source === "template") {
    return templateName ? `Versions of template ${templateName}` : "Versions of this template";
  }
  return "Versions of this dataset's configuration";
}

/** The "In use" / "Latest" badges for one version. A version can be both. */
export interface VersionBadges {
  inUse: boolean;
  latest: boolean;
}

/**
 * The badges for a version: "In use" on the version the dataset currently
 * points at, "Latest" on the highest number. `inUseVersionId` must be the
 * dataset's actual current version, not the editor's save base after a conflict.
 */
export function versionBadges(
  versionId: string,
  options: { inUseVersionId: string | null; latestVersionId: string | null },
): VersionBadges {
  return {
    inUse: options.inUseVersionId !== null && versionId === options.inUseVersionId,
    latest: options.latestVersionId !== null && versionId === options.latestVersionId,
  };
}

/**
 * The note about a dataset's own versions while it is on a template, or null
 * when it has none. The count comes from a count request, not a full list.
 */
export function ownVersionsNote(count: number): string | null {
  if (count <= 0) return null;
  return `This dataset also has ${count} version${count === 1 ? "" : "s"} of its own.`;
}

/** What a "keep" refresh (counts-only) should do with the editor. */
export type KeepRefreshAction = "keep" | "load" | "conflict";

/**
 * Decide what a "keep" refresh does with the editor, by comparing the version
 * the editor is based on with the dataset's version after the refresh:
 * - Same id: nothing changed for the editor, keep it as is.
 * - Different id, no unsaved edits: load the new config.
 * - Different id, unsaved edits: keep the edits and warn. The next save must
 *   still send the old version id as the base so the server detects the conflict.
 */
export function keepRefreshAction(params: {
  editorBaseVersionId: string | null;
  nextVersionId: string | null;
  hasUnsavedChanges: boolean;
}): KeepRefreshAction {
  if (params.editorBaseVersionId === params.nextVersionId) return "keep";
  return params.hasUnsavedChanges ? "conflict" : "load";
}

/**
 * The label for the count of annotations that don't match the label config in
 * use. Each annotation is counted once, however many errors it has. The wording
 * matches the entries page's annotation-error alert.
 */
export function annotationsWithErrorsLabel(count: number): string {
  return `${count} ${pluralizeUnit(count, "annotation has", "annotations have")} errors`;
}

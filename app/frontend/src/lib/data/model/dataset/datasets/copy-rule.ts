import type { IConfig } from "@/plugin/v2/types";

/**
 * The source dataset fields the copy rule reads. `template_id` and
 * `template_archived` describe the template the source's current version
 * belongs to (nil/false when the source is on its own config).
 */
export interface CopyRuleSource {
  label_config_version_owner: "template" | "dataset" | null;
  label_config_newer_version_available: boolean;
  labeling_configuration: IConfig;
  template_id: number | null;
  template_archived: boolean;
}

/** What the dataset form sends to copy a config: a template id, or a config. */
export type CopyRulePayload = { label_config_template_id: string } | { labeling_configuration: IConfig };

/**
 * The copy rule (see the plan, "Copy rule"): when the source dataset is on the
 * latest version of a shared template that isn't archived, the target points to
 * that version (send the template id); otherwise the target gets its own version
 * holding a copy of the source's config (send the config).
 */
export function copyRulePayload(source: CopyRuleSource): CopyRulePayload {
  const pointsAtLatestTemplate =
    source.label_config_version_owner === "template" &&
    !source.label_config_newer_version_available &&
    !source.template_archived &&
    source.template_id != null;

  if (pointsAtLatestTemplate) {
    return { label_config_template_id: String(source.template_id) };
  }

  return { labeling_configuration: source.labeling_configuration };
}

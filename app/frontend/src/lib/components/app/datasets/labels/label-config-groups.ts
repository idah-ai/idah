import type { ModalityShapes, ModalityTagging } from "@/data/model/setting/plugin/types";

/** One section of the label config editor: a group label and its config keys. */
export interface ConfigGroup {
  group: string | null;
  keys: string[];
}

/** Group label for a config key: "Shapes", "Tagging", or null for unknown. */
export function configGroupLabel(
  labelConfigKey: string,
  shapes: ModalityShapes,
  tagging: ModalityTagging,
): string | null {
  if (labelConfigKey === "entry:root") return "Tagging";
  const shapeKey = labelConfigKey.split(":").slice(1).join(":");
  if (shapeKey in shapes) return "Shapes";
  if (shapeKey in tagging) return "Tagging";
  return null;
}

/**
 * Group config keys by their section, one group per section, in the order the
 * sections first appear. Keys keep their given order within a group.
 *
 * Grouping by section (not by consecutive runs) matters when a shape and a
 * tagging key interleave by `order`: consecutive-run grouping would emit two
 * "Shapes" groups, which both duplicates the header and breaks the editor's
 * keyed `{#each}` (`each_key_duplicate`).
 */
export function groupConfigKeys(keys: string[], shapes: ModalityShapes, tagging: ModalityTagging): ConfigGroup[] {
  const groups: ConfigGroup[] = [];
  const byGroup = new Map<string | null, ConfigGroup>();

  for (const key of keys) {
    const group = configGroupLabel(key, shapes, tagging);
    let entry = byGroup.get(group);
    if (!entry) {
      entry = { group, keys: [] };
      byGroup.set(group, entry);
      groups.push(entry);
    }
    entry.keys.push(key);
  }

  return groups;
}

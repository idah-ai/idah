// ---------------------------------------------------------------------------
// Core entry stats — generic across all modalities.
//
// Mirrors the backend EntryStats::CoreStats: annotation / category / shape
// counts computed live from the driver's annotations and label config. Plugin-
// specific stats (e.g. video info) are contributed separately via
// driver.stats.register().
// ---------------------------------------------------------------------------
import { pluginsBackendDataSource } from "@/data/model/setting/plugin/record";
import type { Modalities } from "@/data/model/setting/plugin/types";

import { labelConfigIssueLabel } from "../../utils/label-config-issue-labels";
import type { IIdahDriverV2, IStatEntry } from "../../types";

// Section presentation metadata for the core stat groups. The label-config rows
// live in the "Object" (annotation) section, right after "Total".
const ANNOTATION_SECTION = { section: "annotation", sectionHeader: "Object", unitHeader: "Count" } as const;
const CATEGORY_SECTION = { section: "category", unitHeader: "Count" } as const;
const SHAPE_SECTION = { section: "shape", unitHeader: "Count" } as const;

// The issue codes the server validator can store (mirrors
// AnnotationValidator::SEVERITIES), in display order. Only codes with a count
// above 0 are shown.
const LABEL_CONFIG_ISSUE_CODES = [
  "unknown_tool",
  "unknown_category",
  "unknown_property",
  "type_mismatch",
  "unknown_option",
  "out_of_range",
  "missing_required",
  "hidden_value",
] as const;

// System shapes declared in plugin manifests (e.g. idah-image's "done-area")
// are produced by the plugin itself, not drawn by annotators. Returns the
// fully-qualified shape types ("<modality id>:<shape name>") to exclude from
// every core count — mirrors the backend EntryStats::SystemShapes.
export function systemShapeKeys(modalities: Modalities): Set<string> {
  const keys = new Set<string>();
  for (const [modalityId, mod] of Object.entries(modalities)) {
    for (const shapeName of Object.keys(mod.system_shapes ?? {})) {
      keys.add(`${modalityId}:${shapeName}`);
    }
  }
  return keys;
}

export async function computeCoreStats(driver: IIdahDriverV2): Promise<IStatEntry[]> {
  const annotations = await driver.annotations.fetch();
  const rawConfig = driver.config as Record<string, unknown>;

  // Mirrors the backend EntryStats::SystemShapes: without the modalities data
  // (no plugin system / fetch failure) nothing is excluded and stats are
  // computed as before.
  let systemShapes = new Set<string>();
  try {
    const { modalities } = await pluginsBackendDataSource.modalities();
    systemShapes = systemShapeKeys(modalities);
  } catch (e) {
    console.error("[stats] failed to load system shapes", e);
  }

  // Zero-fill all configured category ids
  const categoryCounts = new Map<string, number>();
  const configuredIds = new Set<string>();
  for (const shapeConfig of Object.values(rawConfig)) {
    if (typeof shapeConfig !== "object" || !shapeConfig || !("values" in shapeConfig)) continue;
    const values = (shapeConfig as { values?: { id?: string }[] }).values ?? [];
    for (const v of values) {
      if (typeof v.id === "string") {
        configuredIds.add(v.id);
        categoryCounts.set(v.id, 0);
      }
    }
  }

  // Zero-fill shape types from config keys — keys containing ":" are modality:tool-type entries
  const shapeCounts = new Map<string, number>();
  for (const key of Object.keys(rawConfig)) {
    if (key.includes(":")) shapeCounts.set(key.slice(key.indexOf(":") + 1), 0);
  }

  // Deduplicate by group — pick root annotation (no parent_id) as representative
  const representativeByGroup = new Map<string, (typeof annotations)[number]>();
  for (const ann of annotations) {
    const meta = ann.metadata;
    const groupKey = meta?.group_id ?? ann.id;
    if (!representativeByGroup.has(groupKey) || !meta?.parent_id) {
      representativeByGroup.set(groupKey, ann);
    }
  }

  for (const ann of representativeByGroup.values()) {
    // Skip soft-deleted annotations (mirrors backend CoreStats)
    if (ann.deleted_at) continue;
    // Skip system shapes (mirrors backend CoreStats)
    if (typeof ann.shape_type === "string" && systemShapes.has(ann.shape_type)) continue;

    // Category — read from ann.category
    const category = ann.category;
    if (typeof category === "string") {
      categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
    }

    // Shape type — strip "<modality>:" prefix (mirrors backend CoreStats)
    const rawType = ann.shape_type;
    if (typeof rawType === "string") {
      const colonIdx = rawType.indexOf(":");
      const shapeKey = colonIdx >= 0 ? rawType.slice(colonIdx + 1) : rawType;
      shapeCounts.set(shapeKey, (shapeCounts.get(shapeKey) ?? 0) + 1);
    }
  }

  // Total count of live (non-deleted) representative annotations, excluding system shapes
  const liveCount = [...representativeByGroup.values()].filter(
    (a) => !a.deleted_at && !(typeof a.shape_type === "string" && systemShapes.has(a.shape_type)),
  ).length;

  // The label-config issue counts, read from the stored check columns (mirrors
  // the backend LabelConfig::IssueStats), so every writer agrees. Counted over
  // live, non-system annotations only (a system shape carries no issues and is
  // not "unchecked" either — mirrors the backend).
  const currentVersionId = driver.dataset?.label_config_version_id ?? null;
  let issueErrorCount = 0;
  let uncheckedCount = 0;
  const perCode = new Map<string, number>();
  for (const ann of annotations) {
    if (ann.deleted_at) continue;
    if (typeof ann.shape_type === "string" && systemShapes.has(ann.shape_type)) continue;
    if (ann.label_config_has_errors === true) issueErrorCount += 1;
    const checked = ann.label_config_checked_version_id ?? null;
    if (checked === null || checked !== currentVersionId) uncheckedCount += 1;
    for (const issue of ann.label_config_issues ?? []) {
      const code = issue?.code;
      if (typeof code === "string") perCode.set(code, (perCode.get(code) ?? 0) + 1);
    }
  }

  // The Object section: "Total" always shows, then a label-config row for each
  // non-zero count — "With errors", one row per issue code, then "Unchecked"
  // last. `order` pins that order (the modal otherwise sorts rows by key).
  const stats: IStatEntry[] = [
    {
      ...ANNOTATION_SECTION,
      key: "annotation.count",
      value: String(liveCount),
      label: "Total",
      order: 0,
    },
  ];

  let order = 1;
  if (issueErrorCount > 0) {
    stats.push({
      ...ANNOTATION_SECTION,
      key: "label_config_issue.count",
      value: String(issueErrorCount),
      label: "With errors",
      order: order++,
    });
  }

  for (const code of LABEL_CONFIG_ISSUE_CODES) {
    const count = perCode.get(code) ?? 0;
    if (count === 0) continue;
    stats.push({
      ...ANNOTATION_SECTION,
      key: `label_config_issue.${code}.count`,
      value: String(count),
      label: labelConfigIssueLabel(code),
      order: order++,
    });
  }

  if (uncheckedCount > 0) {
    stats.push({
      ...ANNOTATION_SECTION,
      key: "label_config_issue.unchecked.count",
      value: String(uncheckedCount),
      label: "Unchecked",
      order: order++,
    });
  }

  for (const [id, count] of categoryCounts) {
    stats.push({
      ...CATEGORY_SECTION,
      key: `category.${id}.count`,
      value: String(count),
      // Category ids not present in the labeling config are orphans — their
      // label was deleted, renamed, or never configured.
      tags: !configuredIds.has(id) ? [{ label: "Deleted", variant: "destructive-outline" }] : undefined,
    });
  }

  for (const [shape, count] of shapeCounts) {
    stats.push({ ...SHAPE_SECTION, key: `shape.${shape}.count`, value: String(count) });
  }

  return stats;
}

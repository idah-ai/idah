// ---------------------------------------------------------------------------
// clean-properties.ts — drop the property values the configuration no longer has.
// ---------------------------------------------------------------------------
//
// Run on every write the editor makes to an annotation's properties or category,
// so a value left over from an older configuration (a removed, hidden or retyped
// property, or an option that is gone) does not survive the save. It never
// throws: a value of the wrong type is dropped before any per-key check runs.

import type { IConfigProperty, IIdahDriverV2 } from "$idah/v2/types";
import { typeMatches } from "$lib/components/App/SelectionPanel";

export type CleanReason = "unknown_property" | "hidden_value" | "type_mismatch" | "unknown_option";

export interface RemovedProperty {
  id: string;
  reason: CleanReason;
}

export interface CleanResult {
  properties: Record<string, unknown>;
  removed: RemovedProperty[];
}

/**
 * Drop the property values the configuration no longer has.
 *
 * - `unknown_property`: a key that isn't defined for the tool;
 * - `hidden_value`: a key the configuration hides, repeated until nothing
 *   changes (a rule that keeps hiding and showing keys is capped at one pass per
 *   key, so the loop always ends);
 * - `type_mismatch`: a value of the wrong type;
 * - `unknown_option`: a single-select value that is no longer an option is
 *   dropped; a multi-select keeps only the ids that still exist, and the key is
 *   dropped when none is left.
 *
 * When the tool no longer exists (`getFilteredConfig` returns undefined) the
 * input is returned unchanged: there is nothing to compare with.
 */
export function cleanProperties(
  driver: IIdahDriverV2,
  shapeType: string,
  category: string,
  properties: Record<string, unknown>,
): CleanResult {
  const removed: RemovedProperty[] = [];
  const next: Record<string, unknown> = { ...properties };

  const shapeConfig = driver.config[shapeType];
  if (!shapeConfig) return { properties, removed: [] };

  // 1. unknown_property — a key that isn't defined for the tool.
  const definedIds = new Set(shapeConfig.properties.map((property) => property.id));
  for (const id of Object.keys(next)) {
    if (!definedIds.has(id)) {
      delete next[id];
      removed.push({ id, reason: "unknown_property" });
    }
  }

  // 2. hidden_value — a key the configuration hides. Removing a hidden key can
  //    change what the rules hide, so repeat until nothing changes. A rule that
  //    keeps hiding and showing keys would loop forever, so cap the passes at
  //    one per key.
  let guard = Object.keys(next).length + 1;
  for (;;) {
    if (guard-- <= 0) break;
    const filtered = driver.getFilteredConfig(shapeType, { category, properties: next });
    if (!filtered) break;
    const visibleIds = new Set(filtered.properties.map((property) => property.id));
    const hiddenKeys = Object.keys(next).filter((id) => !visibleIds.has(id));
    if (!hiddenKeys.length) break;
    for (const id of hiddenKeys) {
      delete next[id];
      removed.push({ id, reason: "hidden_value" });
    }
  }

  // 3. type_mismatch and 4. unknown_option.
  for (const property of shapeConfig.properties) {
    if (!Object.hasOwn(next, property.id)) continue;
    const value = next[property.id];

    if (!typeMatches(value, property.type)) {
      delete next[property.id];
      removed.push({ id: property.id, reason: "type_mismatch" });
      continue;
    }

    if (property.type === "single-select") {
      const optionIds = property.format?.options?.map((option) => option.id) ?? [];
      if (!optionIds.includes(value as string)) {
        delete next[property.id];
        removed.push({ id: property.id, reason: "unknown_option" });
      }
    } else if (property.type === "multi-select") {
      const optionIds = new Set(property.format?.options?.map((option) => option.id) ?? []);
      const kept = (value as string[]).filter((id) => optionIds.has(id));
      if (kept.length === 0) {
        delete next[property.id];
        removed.push({ id: property.id, reason: "unknown_option" });
      } else if (kept.length !== (value as string[]).length) {
        next[property.id] = kept;
        removed.push({ id: property.id, reason: "unknown_option" });
      }
    }
  }

  return { properties: next, removed };
}

/**
 * The short notice shown after an edit dropped values the configuration no
 * longer has, e.g. "Removed 2 values no longer in the configuration: Color,
 * Size". `properties` is the tool's full property list (unfiltered), used to
 * name each removed key; a key with no matching property falls back to its id.
 * Returns undefined when nothing was removed.
 */
export function cleanNoticeText(removed: RemovedProperty[], properties: IConfigProperty[]): string | undefined {
  if (!removed.length) return undefined;
  const labels = removed.map((entry) => properties.find((property) => property.id === entry.id)?.label || entry.id);
  const noun = removed.length === 1 ? "value" : "values";
  return `Removed ${removed.length} ${noun} no longer in the configuration: ${labels.join(", ")}`;
}

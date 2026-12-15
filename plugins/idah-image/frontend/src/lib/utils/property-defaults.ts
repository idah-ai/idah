import type { IIdahDriverV2 } from "$idah/v2/types";

/** Seed a new annotation draft without overriding a value the annotator supplied. */
export function withPropertyDefaults(
  driver: Pick<IIdahDriverV2, "getFilteredConfig">,
  shapeType: string,
  category: string | undefined,
  values: Record<string, unknown> = {},
): Record<string, unknown> {
  if (!category) return values;

  const properties = { ...values };
  const seeded = new Set<string>();
  const seen = new Set<string>();

  while (true) {
    const state = JSON.stringify([...seeded].sort());
    // Conflicting visibility rules can make defaults repeatedly hide and reveal each other.
    if (seen.has(state)) return values;
    seen.add(state);

    const visible = driver.getFilteredConfig(shapeType, { category, properties })?.properties ?? [];
    const visibleIds = new Set(visible.map((property) => property.id));
    const hidden = [...seeded].filter((id) => !visibleIds.has(id));
    if (hidden.length > 0) {
      for (const id of hidden) {
        seeded.delete(id);
        delete properties[id];
      }
      continue;
    }

    const before = seeded.size;
    for (const property of visible) {
      const optionId = property.format.default_option_id;
      if (
        property.type === "single-select" &&
        typeof optionId === "string" &&
        optionId.trim() &&
        !Object.hasOwn(properties, property.id) &&
        property.format.options?.some((option) => option.id === optionId)
      ) {
        properties[property.id] = optionId;
        seeded.add(property.id);
      }
    }
    if (seeded.size === before) return seeded.size > 0 ? properties : values;
  }
}

type PropertyDraft = {
  input: Record<string, unknown>;
  properties: Record<string, unknown>;
};

export function createPropertyDraft(): PropertyDraft {
  return { input: {}, properties: {} };
}

/** Keep explicit edits separate so defaults can be recalculated for each category. */
export function updatePropertyDraft(
  driver: Pick<IIdahDriverV2, "getFilteredConfig">,
  shapeType: string,
  category: string | undefined,
  input: PropertyDraft["input"],
  properties?: PropertyDraft["properties"],
  propertyId?: string,
): PropertyDraft {
  const nextInput = properties && propertyId !== undefined ? { ...input, [propertyId]: properties[propertyId] } : input;
  return { input: nextInput, properties: withPropertyDefaults(driver, shapeType, category, nextInput) };
}

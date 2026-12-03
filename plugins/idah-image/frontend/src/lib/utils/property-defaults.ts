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
  const visibleProperties = () => driver.getFilteredConfig(shapeType, { category, properties })?.properties ?? [];

  // A default can make another property visible.
  while (true) {
    const before = seeded.size;
    for (const property of visibleProperties()) {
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
    if (seeded.size === before) break;
  }

  // Defaults can also hide another property. Remove only values seeded here.
  while (seeded.size > 0) {
    const visible = new Set(visibleProperties().map((property) => property.id));
    const hidden = [...seeded].filter((id) => !visible.has(id));
    if (hidden.length === 0) break;
    for (const id of hidden) {
      seeded.delete(id);
      delete properties[id];
    }
  }
  return seeded.size > 0 ? properties : values;
}

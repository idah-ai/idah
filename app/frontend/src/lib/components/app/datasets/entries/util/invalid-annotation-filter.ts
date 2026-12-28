import type { Filters } from "@/data/filtering";

/** Clear user filters before enabling the "only entries with errors" view. */
export function invalidAnnotationFilterChanges(filters: Filters, checked: boolean): Filters {
  const cleared = Object.fromEntries(Object.keys(filters).map((key) => [key, undefined]));
  return { ...cleared, has_invalid_annotation: checked ? true : undefined };
}

import type { Filters } from "@/data/filtering";

function legacyKeys(filters: Filters): string[] {
  const resourceIds = Array.isArray(filters.resource_id) ? filters.resource_id : [filters.resource_id];
  const hasExactId = resourceIds.some((id) => typeof id === "string" && id.trim());
  return [
    ...(Object.hasOwn(filters, "resource_id__match") ? ["resource_id__match"] : []),
    ...(Object.hasOwn(filters, "resource_type__in") && !hasExactId ? ["resource_type__in"] : []),
  ];
}

export function cleanAuditLogFilters(savedFilters: Filters, url: URL) {
  const filters = { ...savedFilters };
  for (const key of legacyKeys(filters)) delete filters[key];

  const cleanUrl = new URL(url);
  const urlFilters: Record<string, string[]> = {};
  const keys = new Map<string, string>();
  for (const [param, value] of url.searchParams) {
    const match = /^(?:filter|filters)\[(resource_id|resource_id__match|resource_type__in)\](?:\[\d*\])?$/.exec(param);
    if (!match) continue;
    const key = match[1];
    (urlFilters[key] ??= []).push(value);
    keys.set(param, key);
  }

  const retired = legacyKeys({ ...filters, ...urlFilters });
  for (const [param, key] of keys) {
    if (retired.includes(key)) cleanUrl.searchParams.delete(param);
  }

  return { filters, url: cleanUrl };
}

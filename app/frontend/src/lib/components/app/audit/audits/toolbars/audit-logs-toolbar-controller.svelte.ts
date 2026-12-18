import { isValid, parseISO } from "date-fns";
import { SvelteSet } from "svelte/reactivity";

import { DatasetRecord, datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
import { AnnotationRecord, annotationsBackendDataSource } from "@/data/model/dataset/annotations/record";
import { entriesBackendDataSource, EntryRecord } from "@/data/model/dataset/entries/record";
import { convertSearchParamsToHash } from "@/utils/uri";

import type { Record } from "@/data/model/Record";
import type { DataListSource } from "@/data/DataSource";
import type { FilterDataSourceParams, TablePreferences } from "@/components/app/datasource-table/types";

type FilterKey = "time" | "project" | "dataset" | "entry" | "annotation" | "account" | "event";

function filterIds(value: unknown): string[] {
  return (Array.isArray(value) ? value : value ? [value] : []).map(String);
}

function hierarchyFilters(projects: string[], datasets: string[] = [], entries: string[] = []) {
  return {
    ...(projects.length ? { project_id: projects } : {}),
    ...(datasets.length ? { dataset_id: datasets } : {}),
    ...(entries.length ? { entry_id: entries } : {}),
  };
}

function annotationFilters(ids: string[]) {
  return {
    resource_id: ids.length ? ids : undefined,
    resource_type__in: ids.length ? ["annotations"] : undefined,
  };
}

export class AuditLogsToolbarController {
  // Variables
  private urlFilters = $derived.by(() => convertSearchParamsToHash(this.getUrl().searchParams));

  activeFilter = $state<FilterKey>();
  hierarchyBusy = $state(false);
  hierarchyError = $state("");
  private destroyed = false;

  private filters = $derived.by(() => ({ ...this.getPreferences()?.filters, ...this.urlFilters }));
  private parsedStart = $derived(parseISO(String(this.filters.event_timestamp__gte ?? "")));
  private parsedEnd = $derived(parseISO(String(this.filters.event_timestamp__lte ?? "")));
  start = $derived(isValid(this.parsedStart) ? this.parsedStart : undefined);
  end = $derived(isValid(this.parsedEnd) ? this.parsedEnd : undefined);
  private rawAccounts = $derived(this.filters.actor_account_id__in ?? this.filters.actor_account_id__eq);
  accountIds = $derived(
    (Array.isArray(this.rawAccounts) ? this.rawAccounts : this.rawAccounts ? [this.rawAccounts] : [])
      .map(Number)
      .filter(Number.isSafeInteger),
  );
  noProject = $derived(this.filters.project_id__exists === false || this.filters.project_id__exists === "false");
  projectIds = $derived(filterIds(this.filters.project_id));
  noProjectOnly = $derived(this.noProject && !this.projectIds.length);
  datasetIds = $derived(filterIds(this.filters.dataset_id));
  entryIds = $derived(filterIds(this.filters.entry_id));
  annotationIds = $derived(
    filterIds(this.filters.resource_type__in).includes("annotations") ? filterIds(this.filters.resource_id) : [],
  );
  selectedEvents = $derived([...new SvelteSet(filterIds(this.filters.event__in))]);
  datasetScope = $derived(hierarchyFilters(this.projectIds));
  entryScope = $derived(hierarchyFilters(this.projectIds, this.datasetIds));
  annotationScope = $derived(hierarchyFilters(this.projectIds, this.datasetIds, this.entryIds));
  depth = $derived(
    this.annotationIds.length
      ? 4
      : this.entryIds.length
        ? 3
        : this.datasetIds.length
          ? 2
          : this.projectIds.length && !this.noProject
            ? 1
            : 0,
  );
  private clearKeys = $derived(Object.keys(this.filters).filter((key) => key !== "actor_account_role_name__nin"));

  hasFilters = $derived(this.clearKeys.length > 0);

  constructor(
    private readonly getPreferences: () => TablePreferences | undefined,
    private readonly getUrl: () => URL,
    private readonly onFilter: (params: FilterDataSourceParams) => Promise<void>,
  ) {}

  dispose(): void {
    this.destroyed = true;
  }

  // Functions
  setFilterOpen(key: FilterKey, open: boolean) {
    if (open) this.activeFilter = key;
    else if (this.activeFilter === key) this.activeFilter = undefined;
  }

  restoreFilterFocus(key: FilterKey, event: Event) {
    if (this.activeFilter && this.activeFilter !== key) event.preventDefault();
  }

  handleFilterOutside = (event: Event) => {
    if (event.target instanceof Element && event.target.closest("[data-audit-filter-trigger]")) event.preventDefault();
  };

  private async retainInScope(
    source: DataListSource<Record>,
    resourceType: string,
    selected: string[],
    scope: ReturnType<typeof hierarchyFilters>,
  ): Promise<string[]> {
    if (!selected.length || !Object.keys(scope).length) return selected;

    const matching = await source.list({
      filters: { ...scope, id: selected },
      fields: { [resourceType]: ["id"] },
      pagination: { page: 1, itemsPerPage: 100 },
      sort: ["id"],
      all: true,
      noCache: true,
    });
    const ids = new SvelteSet(matching.data.map(({ id }) => id));
    return selected.filter((id) => ids.has(id));
  }

  async changeHierarchy(
    level: "project_id" | "dataset_id" | "entry_id",
    ids: string[],
    includeNoProject = this.noProject,
  ) {
    if (this.hierarchyBusy) return;
    this.hierarchyBusy = true;
    this.hierarchyError = "";
    const before = this.filters;
    const beforeUrl = this.getUrl().search;
    const hadFilters = this.clearKeys.length > 0;
    try {
      const projects = level === "project_id" ? ids : this.projectIds;
      let datasets = level === "dataset_id" ? ids : filterIds(before.dataset_id);
      let entries = level === "entry_id" ? ids : filterIds(before.entry_id);
      const selectedAnnotations = this.annotationIds;

      if (level === "project_id" && includeNoProject && !projects.length) {
        await this.onFilter({
          filters: {
            project_id: undefined,
            project_id__exists: false,
            dataset_id: undefined,
            entry_id: undefined,
            ...(selectedAnnotations.length ? annotationFilters([]) : {}),
          },
        });
        return;
      }

      if (level === "project_id") {
        datasets = await this.retainInScope(
          datasetsBackendDataSource,
          DatasetRecord.type,
          datasets,
          hierarchyFilters(projects),
        );
      }
      if (level !== "entry_id") {
        entries = await this.retainInScope(
          entriesBackendDataSource,
          EntryRecord.type,
          entries,
          hierarchyFilters(projects, datasets),
        );
      }
      const annotations = await this.retainInScope(
        annotationsBackendDataSource,
        AnnotationRecord.type,
        selectedAnnotations,
        hierarchyFilters(projects, datasets, entries),
      );

      if (this.destroyed) return;

      const current = this.filters;
      if (
        this.getUrl().search !== beforeUrl ||
        (hadFilters && !this.clearKeys.length) ||
        current.project_id__exists !== before.project_id__exists ||
        ["project_id", "dataset_id", "entry_id", "resource_id", "resource_type__in"].some(
          (key) => JSON.stringify(filterIds(current[key])) !== JSON.stringify(filterIds(before[key])),
        )
      )
        return;

      await this.onFilter({
        filters: {
          project_id: projects.length ? projects : undefined,
          ...(level === "project_id" ? { project_id__exists: includeNoProject ? false : undefined } : {}),
          dataset_id: datasets.length ? datasets : undefined,
          entry_id: entries.length ? entries : undefined,
          ...(selectedAnnotations.length ? annotationFilters(annotations) : {}),
        },
      });
    } catch {
      this.hierarchyError = "Could not update the hierarchy filters. Try again.";
    } finally {
      this.hierarchyBusy = false;
    }
  }

  applyTime = (start?: Date, end?: Date) =>
    this.onFilter({
      filters: {
        event_timestamp__gte: start?.toISOString(),
        event_timestamp__lte: end?.toISOString(),
      },
    });

  clearTime = () => {
    if (this.filters.event_timestamp__gte !== undefined || this.filters.event_timestamp__lte !== undefined) {
      return this.applyTime();
    }
  };

  setNoProject = (checked: boolean) =>
    checked === true && !this.projectIds.length
      ? this.changeHierarchy("project_id", [], true)
      : this.onFilter({ filters: { project_id__exists: checked === true ? false : undefined } });

  setAnnotations = (ids: string[]) => this.onFilter({ filters: annotationFilters(ids) });

  setAccounts = (ids: string[]) =>
    this.onFilter({
      filters: { actor_account_id__in: ids.length ? ids.map(Number) : undefined, actor_account_id__eq: undefined },
    });

  setEvents = (events: string[]) => this.onFilter({ filters: { event__in: events.length ? events : undefined } });

  clearAll = async () => {
    this.hierarchyError = "";
    await this.onFilter({
      filters: Object.fromEntries(this.clearKeys.map((key) => [key, undefined])),
    });
  };
}

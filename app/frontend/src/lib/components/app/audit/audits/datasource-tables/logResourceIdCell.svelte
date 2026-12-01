<script lang="ts">
  import { ExternalLinkIcon } from "@lucide/svelte";

  import Link from "@/components/ui/text/Link.svelte";
  import Text from "@/components/ui/text/Text.svelte";

  import { LogRecord } from "@/data/model/audit/logs/record";
  import { getLogResourceDetails } from "@/data/model/audit/logs/utils";
  import { DatasetRecord } from "@/data/model/dataset/dataset-record";
  import { EntryRecord } from "@/data/model/dataset/entries/record";
  import { ProjectMemberRecord } from "@/data/model/dataset/projects/members/record";
  import { ProjectRecord } from "@/data/model/dataset/projects/project-record";
  import { AccountRecord } from "@/data/model/iam/accounts/record";
  import { OrganizationRecord } from "@/data/model/iam/organizations/record";
  import { MediaRecord } from "@/data/model/media/medias/medias-record";
  import { StorageTargetRecord } from "@/data/model/setting/storage_target/record";
  import { ExportRecord } from "@/data/model/sync/exports/record";

  import type { DataTableCellBaseProps } from "@/components/app/datasource-table/types";

  // Props
  let { record: logRecord, contexts }: DataTableCellBaseProps<LogRecord> = $props();

  // Variables
  type Context = {
    accounts: AccountRecord[];
    organizations: OrganizationRecord[];
    projects: ProjectRecord[];
    projectMembers: ProjectMemberRecord[];
    datasets: DatasetRecord[];
    entries: EntryRecord[];
    medias: MediaRecord[];
    exports: ExportRecord[];
    storageTargets: StorageTargetRecord[];
  };
  let {
    accounts,
    organizations,
    projects,
    projectMembers,
    datasets,
    entries,
    medias,
    exports,
    storageTargets,
  }: Context = $derived(
    (contexts as Context) || {
      accounts: [],
      organizations: [],
      projects: [],
      projectMembers: [],
      datasets: [],
      entries: [],
      medias: [],
      exports: [],
      storageTargets: [],
    },
  );

  let { resource_type, resource_id, project_id, dataset_id, entry_id } = $derived(logRecord);
  let resourceDetails = $derived(
    getLogResourceDetails(logRecord, {
      accounts,
      organizations,
      projects,
      projectMembers,
      datasets,
      entries,
      medias,
      exports,
      storageTargets,
    }),
  );
  let resourceDetail = $derived(resourceDetails[resource_type]);
  let parents = $derived(
    [
      project_id && resource_type !== "projects"
        ? (projects.find(({ id }) => id === project_id)?.name ?? project_id)
        : null,
      dataset_id && resource_type !== "datasets"
        ? (datasets.find(({ id }) => id === dataset_id)?.name ?? dataset_id)
        : null,
      entry_id && resource_type !== "entries" ? (entries.find(({ id }) => id === entry_id)?.name ?? entry_id) : null,
    ].filter(Boolean),
  );
  let resourceName = $derived(resourceDetail?.name || resource_id);
</script>

<div class="flex items-center justify-between gap-2">
  <Text size="sm" class="max-w-96 truncate" title={[...parents, resourceName].join(" › ")}>
    {#if parents.length}
      <span class="text-muted-foreground">{parents.join(" › ")} › </span>
    {/if}
    {resourceName}
  </Text>

  {#if resourceDetail?.url}
    <Link
      href={resourceDetail.url}
      target="_blank"
      class="shrink-0 p-1"
      aria-label={`View resource: ${resourceName}`}
      title="View resource"
    >
      <ExternalLinkIcon class="size-3.5" />
    </Link>
  {/if}
</div>

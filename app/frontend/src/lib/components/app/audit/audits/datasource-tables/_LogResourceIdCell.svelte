<script lang="ts">
  import { ExternalLinkIcon } from "@lucide/svelte";

  import * as Breadcrumb from "@/components/ui/breadcrumb";
  import Link from "@/components/ui/text/Link.svelte";
  import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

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
  const tooltipId = $props.id();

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

  let { resource_type, resource_id, project_id, dataset_id, entry_id, action, metadata } = $derived(logRecord);
  let updateCount = $derived(metadata?.update_count);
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
  let trigger = $state<HTMLElement | null>(null);
  let pathWidth = $state(0);
  let tooltipOpen = $state(false);
  const showTooltip = $derived(tooltipOpen && !!trigger && pathWidth > 0 && trigger.scrollWidth > pathWidth);
</script>

<div class="flex min-w-0 items-center gap-2">
  <div class="min-w-0 flex-1 [contain:inline-size]" bind:clientWidth={pathWidth}>
    <TooltipProvider>
      <Tooltip
        bind:open={
          () => showTooltip, (open) => (tooltipOpen = open && !!trigger && trigger.scrollWidth > trigger.clientWidth)
        }
      >
        <TooltipTrigger>
          {#snippet child({ props: { type: _type, ...props } })}
            <Breadcrumb.Root
              {...props}
              bind:ref={trigger}
              tabindex={0}
              aria-label="Resource path"
              aria-describedby={showTooltip ? tooltipId : undefined}
              class="truncate text-left text-sm"
            >
              {#if resource_type === "annotations" && action === "updated" && updateCount != null}
                <span class="text-muted-foreground">{updateCount} {updateCount === 1 ? "update" : "updates"} · </span>
              {/if}

              <Breadcrumb.List class="inline whitespace-nowrap">
                {#each parents as parent, index (index)}
                  <Breadcrumb.Item class="inline">{parent}</Breadcrumb.Item>
                  <Breadcrumb.Separator class="mx-1 inline [&>svg]:inline" />
                {/each}
                <Breadcrumb.Item class="inline">
                  <Breadcrumb.Page>{resourceName}</Breadcrumb.Page>
                </Breadcrumb.Item>
              </Breadcrumb.List>
            </Breadcrumb.Root>
          {/snippet}
        </TooltipTrigger>

        <TooltipContent
          id={tooltipId}
          role="tooltip"
          class="max-w-[min(28rem,calc(100vw-2rem))] wrap-anywhere whitespace-normal"
        >
          {[...parents, resourceName].join(" › ")}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>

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

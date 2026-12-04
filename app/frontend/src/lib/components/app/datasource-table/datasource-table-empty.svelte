<script lang="ts">
  import { FunnelXIcon, InboxIcon, SearchXIcon } from "@lucide/svelte";
  import { getContext, type Snippet } from "svelte";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import { TableCell, TableRow } from "@/components/ui/table";

  // Props
  interface Props {
    columnSpan: number;
    isFiltering: boolean;
  }
  let { columnSpan, isFiltering }: Props = $props();

  // Contexts
  const dataTableName: string = getContext("dataTableName");
  const clearFilters = getContext<() => Promise<void>>("clearFilters");
  const addNewRecordButton: Snippet | undefined = getContext("addNewRecordButton");
  const emptyState: Snippet | undefined = getContext("emptyState");
  const filteredState: Snippet | undefined = getContext("filteredState");
</script>

<TableRow class="h-[50vh] min-h-[50vh]">
  <TableCell colspan={columnSpan}>
    {#if isFiltering}
      {#if filteredState}
        {@render filteredState()}
      {:else}
        <ResponseBlock
          title="No {dataTableName} found"
          description="Try adjusting your filters to find what you're looking for or add a new {dataTableName}."
          icon={SearchXIcon}
        >
          {#snippet actions()}
            <Button variant="outline" onclick={clearFilters}>
              <FunnelXIcon class="size-4"></FunnelXIcon>
              Clear filters
            </Button>

            {#if addNewRecordButton}
              {@render addNewRecordButton()}
            {/if}
          {/snippet}
        </ResponseBlock>
      {/if}
    {:else if emptyState}
      {@render emptyState()}
    {:else}
      <ResponseBlock
        title="No {dataTableName}"
        description="Please add a {dataTableName} to get started"
        icon={InboxIcon}
      >
        {#snippet actions()}
          {#if addNewRecordButton}
            {@render addNewRecordButton()}
          {/if}
        {/snippet}
      </ResponseBlock>
    {/if}
  </TableCell>
</TableRow>

<script lang="ts">
  import { page } from "$app/state";

  import Link from "@/components/ui/text/Link.svelte";

  import type { DataTableCellBaseProps } from "@/components/app/datasource-table/types";
  import type { DatasetRecord } from "@/data/model/dataset/dataset-record";

  let { record: dataset }: DataTableCellBaseProps<DatasetRecord> = $props();

  let projectId = $derived(page.params.projectId);
</script>

<Link href="/projects/{projectId}/datasets/{dataset.id}/entries" showIcon>
  {dataset.name}
</Link>

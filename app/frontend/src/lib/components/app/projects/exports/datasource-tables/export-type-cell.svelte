<script lang="ts">
  import { classifyExport } from "@/components/app/sync/exports/utils";
  import { Badge } from "@/components/ui/badge";

  import { ExportRecord } from "@/data/model/sync/exports/record";

  import type { DataTableCellBaseProps } from "@/components/app/datasource-table/types";

  let { record: exportRecord }: DataTableCellBaseProps<ExportRecord> = $props();

  let kind = $derived(classifyExport(exportRecord));
</script>

<Badge variant="default">{kind === "entry" ? "Entry" : "Dataset"}</Badge>

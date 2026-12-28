<script lang="ts">
  import Label from "@/components/ui/label/label.svelte";

  import { ApiKeyRecord } from "@/data/model/iam/api-keys/record";

  import type { DataTableCellBaseProps } from "@/components/app/datasource-table/types";

  let { record: apiKeyRecord }: DataTableCellBaseProps<ApiKeyRecord> = $props();

  let { key_label } = $derived(apiKeyRecord);
</script>

<Label>{key_label}</Label>

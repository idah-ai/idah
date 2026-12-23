<script lang="ts">
  import { Badge, type BadgeVariant } from "@/components/ui/badge";
  import { Spinner } from "@/components/ui/spinner";

  import { Record } from "@/data/model/Record";
  import { humanize, truncate } from "@/utils/string";

  import type { DataSource } from "@/data/DataSource";

  // Props
  interface Props {
    values: Array<string | number | null>;
    maxShown?: number;
    truncateLength?: number;
    dataSource?: DataSource<Record>;
    displayKey?: string;
    variant?: BadgeVariant;
    // Makes each fetched record's badge a link (with a dataSource only).
    href?: (record: Record) => string;
  }
  let {
    values = $bindable([]),
    maxShown = 1,
    truncateLength = 30,
    dataSource,
    displayKey = "name",
    variant = "outline",
    href,
  }: Props = $props();

  // Records
  let records: Record[] = $state([]);

  // Functions
  async function fetchData(): Promise<void> {
    if (!dataSource) throw new Error("dataSource is required");
    if (!values) return;

    const results = await Promise.all(values.map((v) => dataSource.get(String(v))));
    records = results.map((r) => r.data);
  }
</script>

<div class="flex w-full gap-1">
  {#if !dataSource}
    {#each values.slice(0, maxShown) as value, index (index)}
      <Badge {variant} rounded="full">{humanize(truncate(String(value), truncateLength))}</Badge>
    {/each}

    {#if values.slice(maxShown).length}
      <Badge {variant} rounded="full">+{values.slice(maxShown).length} more...</Badge>
    {/if}
  {/if}

  {#if dataSource}
    {#await fetchData()}
      <Spinner size="sm"></Spinner>
    {:then _}
      {#each records.slice(0, maxShown) as record, index (index)}
        <Badge {variant} rounded="full" href={href?.(record)} class={href ? "hover:underline" : undefined}>
          {humanize(truncate(record[displayKey], truncateLength))}
        </Badge>
      {/each}

      {#if records.length > maxShown}
        <Badge {variant} rounded="full">+{records.length - maxShown} more...</Badge>
      {/if}
    {/await}
  {/if}
</div>

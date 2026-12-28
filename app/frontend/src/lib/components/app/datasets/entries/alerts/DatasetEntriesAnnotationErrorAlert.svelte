<script lang="ts">
  import { TriangleAlertIcon } from "@lucide/svelte";

  import * as Alert from "$lib/components/ui/alert/index";
  import CheckboxField from "@/components/app/forms/fields/input/checkbox-field.svelte";

  import { pluralizeUnit } from "@/utils/unit";
  import { datasetsBackendDataSource } from "@/data/model/dataset/dataset-record";
  import type { Resource } from "@/security/types";

  interface Props {
    datasetId: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  }
  let { datasetId, checked, onCheckedChange }: Props = $props();

  const resource: Resource = "dataset:entries";

  interface Counts {
    invalid: number;
    unchecked: number;
    syncing: boolean;
  }

  /**
   * Read the dataset's live annotation counts from `GET /datasets/:id` (one
   * indexed count over the annotation columns), so a config move shows at once.
   * `unchecked` is only meaningful while a sweep runs (`syncing_stats`).
   */
  async function getCounts(): Promise<Counts> {
    const res = await datasetsBackendDataSource.get(datasetId, { noCache: true });
    const dataset = res.data;
    return {
      invalid: dataset.label_config_invalid_count ?? 0,
      unchecked: dataset.label_config_unchecked_count ?? 0,
      syncing: dataset.syncing_stats === true,
    };
  }
</script>

{#await getCounts() then counts}
  {#if counts.invalid > 0 || (counts.syncing && counts.unchecked > 0) || checked}
    <Alert.Root class="bg-destructive/10 border-destructive/50 text-destructive">
      <TriangleAlertIcon />

      <Alert.Description class=" text-destructive inline-flex flex-col text-sm">
        {#if counts.invalid > 0}
          <span>
            <strong>{counts.invalid} {pluralizeUnit(counts.invalid, "annotation has", "annotations have")}</strong>
            <span>errors.</span>
          </span>
        {:else}
          <span>No annotations currently have errors.</span>
        {/if}
        {#if counts.syncing && counts.unchecked > 0}
          <span>
            {counts.unchecked}
            {pluralizeUnit(counts.unchecked, "annotation is", "annotations are")} still being checked.
          </span>
        {/if}
      </Alert.Description>

      <Alert.Action class="mt-1 flex items-center gap-2">
        <CheckboxField
          checkboxClass="border-destructive data-[state=checked]:border-destructive data-[state=checked]:bg-destructive focus-visible:ring-destructive/50"
          name="{resource}/has_invalid_annotation"
          label="Show only entries with errors"
          {checked}
          {onCheckedChange}
        />
      </Alert.Action>
    </Alert.Root>
  {/if}
{:catch}
  {#if checked}
    <Alert.Root class="bg-destructive/10 border-destructive/50 text-destructive">
      <TriangleAlertIcon />
      <Alert.Description>Could not load the annotation error count.</Alert.Description>
      <Alert.Action>
        <CheckboxField
          name="{resource}/has_invalid_annotation"
          label="Show only entries with errors"
          {checked}
          {onCheckedChange}
        />
      </Alert.Action>
    </Alert.Root>
  {/if}
{/await}

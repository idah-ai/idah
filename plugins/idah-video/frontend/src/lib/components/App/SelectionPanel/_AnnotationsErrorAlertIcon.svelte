<script lang="ts">
  import { TriangleAlertIcon } from "@lucide/svelte";

  import Tooltips from "$lib/components/ui/Tooltips/Tooltips.svelte";

  import { pluralizeUnit } from "$lib/utils/unit";
  import { labelConfigIssueLabel } from "$lib/utils/label-config-issue-labels";

  import type { IVideoAnnotationRecord } from "$lib/types";
  import type { ILabelConfigIssue } from "$idah/v2/types";

  interface Props {
    annotations: IVideoAnnotationRecord[];
  }
  let { annotations }: Props = $props();

  const live = $derived(annotations.filter((a) => !a.deleted_at));
  const errorCount = $derived(live.filter((a) => a.label_config_has_errors === true).length);
  const warningCount = $derived(
    live.filter((a) => a.label_config_has_errors !== true && (a.label_config_issues?.length ?? 0) > 0).length,
  );

  /** The readable labels of the stored issues of a severity, with the number of annotations that have each. */
  function labels(severity: ILabelConfigIssue["severity"]): { label: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const ann of live) {
      const codes = new Set<string>();
      for (const issue of ann.label_config_issues ?? []) {
        if (issue.severity === severity) codes.add(issue.code);
      }
      for (const code of codes) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([code, count]) => ({ label: labelConfigIssueLabel(code), count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  const errorLabels = $derived(labels("error"));
  const warningLabels = $derived(labels("warning"));
</script>

{#if errorCount > 0 || warningCount > 0}
  <Tooltips align="center">
    {#snippet trigger()}
      <div
        class={errorCount > 0
          ? "bg-destructive/10 text-destructive flex size-5 items-center justify-center rounded-full"
          : "flex size-5 items-center justify-center rounded-full bg-amber-500/10 text-amber-600"}
      >
        <TriangleAlertIcon class="size-3" />
      </div>
    {/snippet}

    {#snippet content()}
      <div class="flex flex-col gap-1 text-xs">
        {#if errorCount > 0}
          <span>{errorCount} annotation {pluralizeUnit(errorCount, "error")}</span>
        {/if}
        {#if warningCount > 0}
          <span>{warningCount} annotation {pluralizeUnit(warningCount, "warning")}</span>
        {/if}
        {#if errorLabels.length > 0}
          <div class="flex flex-col gap-0.5">
            <span class="font-semibold">Errors</span>
            <ul class="list-disc pl-4">
              {#each errorLabels as entry (entry.label)}
                <li>{entry.count} {entry.label}</li>
              {/each}
            </ul>
          </div>
        {/if}
        {#if warningLabels.length > 0}
          <div class="flex flex-col gap-0.5">
            <span class="font-semibold">Warnings</span>
            <ul class="list-disc pl-4">
              {#each warningLabels as entry (entry.label)}
                <li>{entry.count} {entry.label}</li>
              {/each}
            </ul>
          </div>
        {/if}
      </div>
    {/snippet}
  </Tooltips>
{/if}

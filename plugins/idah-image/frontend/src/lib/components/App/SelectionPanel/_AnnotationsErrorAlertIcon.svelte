<script lang="ts">
  import { TriangleAlertIcon } from "@lucide/svelte";

  import Tooltips from "$lib/components/ui/Tooltips/Tooltips.svelte";

  import { pluralizeUnit } from "$lib/utils/unit";

  import type { IImageAnnotationRecord } from "$lib/types";
  import type { ILabelConfigIssue } from "$idah/v2/types";

  interface Props {
    annotations: IImageAnnotationRecord[];
  }
  let { annotations }: Props = $props();

  const live = $derived(annotations.filter((a) => !a.deleted_at));
  const errorCount = $derived(live.filter((a) => a.label_config_has_errors === true).length);
  const warningCount = $derived(
    live.filter((a) => a.label_config_has_errors !== true && (a.label_config_issues?.length ?? 0) > 0).length,
  );

  /** The stored issue codes of a severity, deduplicated and sorted. */
  function codes(severity: ILabelConfigIssue["severity"]): string[] {
    const seen = new Set<string>();
    for (const ann of live) {
      for (const issue of ann.label_config_issues ?? []) {
        if (issue.severity === severity) seen.add(issue.code);
      }
    }
    return [...seen].sort();
  }

  const errorCodes = $derived(codes("error"));
  const warningCodes = $derived(codes("warning"));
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
        {#if errorCodes.length > 0}
          <span>Errors: {errorCodes.join(", ")}</span>
        {/if}
        {#if warningCodes.length > 0}
          <span>Warnings: {warningCodes.join(", ")}</span>
        {/if}
      </div>
    {/snippet}
  </Tooltips>
{/if}

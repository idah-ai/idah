<script lang="ts">
  // ---------------------------------------------------------------------------
  // _AnnotationIssues.svelte — the stored label-config issues of an annotation.
  //
  // The readable messages the server stored for an annotation, one line per
  // issue, errors first then warnings. Shared by the annotation list item's
  // tooltip and the on-canvas warning card, so both read the same wording
  // (utils/label-config-issue-message.ts).
  // ---------------------------------------------------------------------------
  import { TriangleAlertIcon } from "@lucide/svelte";

  import { issueMessages } from "$lib/utils/label-config-issue-message";
  import { getDriver } from "$lib/state/driver.svelte";

  import type { IAnnotationRecord } from "$idah/v2/types";

  interface Props {
    annotations: IAnnotationRecord[];
    /** Only the errors (the list item's "Annotation errors" card). */
    errorsOnly?: boolean;
  }
  let { annotations, errorsOnly = false }: Props = $props();

  // A flat list, errors first then warnings; identical lines are merged.
  const messages = $derived(issueMessages(annotations, getDriver(), { errorsOnly }));
</script>

{#if messages.length > 0}
  <div class="flex flex-col gap-2">
    <div class="text-destructive inline-flex items-center gap-1">
      <TriangleAlertIcon class="size-4 shrink-0" />
      <span class="font-semibold">Annotation errors</span>
    </div>
    <ul class="list-disc pl-4 text-xs">
      {#each messages as message (message)}
        <li>{message}</li>
      {/each}
    </ul>
  </div>
{/if}

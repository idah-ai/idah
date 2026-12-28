<script lang="ts">
  import Form from "@/components/app/forms/form.svelte";
  import Button from "@/components/ui/button/button.svelte";
  import MultipleSelectFeedbacksField from "@/plugin/layout/sidebar/notes/inputs/MultipleSelectFeedbacksField.svelte";
  import NoteContentMdField from "@/plugin/layout/sidebar/notes/inputs/NoteContentMdField.svelte";

  import { cn } from "@/utils";

  interface Props {
    class?: string | null;

    showFeedbackField?: boolean;
    feedbackValues: string[];
    onFeedbackSelected: (selected: string[]) => void;

    contentValue: string | null;
    onContentChange: (newValue: string) => void;
    contentLabel?: string;
    contentPlaceholder?: string;

    showCancel?: boolean;
    onCancel?: () => void;

    onSubmit: () => Promise<void> | void;
    submitLabel?: string;
    loading?: boolean;
    loadingLabel?: string;

    // Additational disabled condition (e.g. permission check)
    disabled?: boolean;
  }

  let {
    class: className,

    showFeedbackField = true,
    feedbackValues,
    onFeedbackSelected,

    contentValue,
    onContentChange,
    contentLabel = "Comment",
    contentPlaceholder = "Leave a comment here",

    showCancel = false,
    onCancel,

    onSubmit,
    submitLabel = "Save",
    loading = false,
    loadingLabel = "Saving...",

    disabled: externalDisabled = false,
  }: Props = $props();

  let internalDisabled = $derived(!contentValue?.trim() && (showFeedbackField ? feedbackValues.length === 0 : true));
  let submitDisabled = $derived(externalDisabled || internalDisabled);

  function handleFeedbackSelected(selected: string[]) {
    onFeedbackSelected(selected);
  }

  function handleContentChange(newValue: string) {
    onContentChange(newValue);
  }
</script>

<Form class={cn("gap-2", className)}>
  {#if showFeedbackField}
    <MultipleSelectFeedbacksField values={feedbackValues} onSelected={handleFeedbackSelected} />
  {/if}

  <NoteContentMdField
    label={contentLabel}
    placeholder={contentPlaceholder}
    value={contentValue}
    oninput={(e) => handleContentChange(e.currentTarget.value)}
  />

  <div class="flex w-full items-center justify-end gap-2">
    {#if showCancel}
      <Button
        variant="outline"
        size="sm"
        onclick={(e) => {
          e.stopPropagation();
          onCancel?.();
        }}
      >
        Cancel
      </Button>
    {/if}

    <Button
      size="sm"
      disabled={submitDisabled}
      {loading}
      {loadingLabel}
      onclick={async (e) => {
        e.stopPropagation();
        if (submitDisabled) return;
        await onSubmit();
      }}
    >
      {submitLabel}
    </Button>
  </div>
</Form>

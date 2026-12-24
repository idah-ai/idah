// ---------------------------------------------------------------------------
// clean-notice.svelte.ts — the notice shown after an edit dropped stale values.
// ---------------------------------------------------------------------------

/**
 * The message shown in the properties panel after an edit removed values the
 * configuration no longer has, e.g. "Removed 2 values no longer in the
 * configuration: Color, Size". Undefined when the last edit removed nothing.
 * Set by the workspace's write paths, read by the panel; never a modal.
 */
let message = $state<string | undefined>(undefined);

export const cleanNotice = {
  get message() {
    return message;
  },
  set(value: string | undefined) {
    message = value;
  },
  clear() {
    message = undefined;
  },
};

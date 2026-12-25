<script lang="ts">
  import { getDriver } from "$lib/state/driver.svelte";
  import { ui } from "$lib/state/ui.svelte";
  import { saveAnnotationExtension } from "$lib/settings";
  import type { AnnotationExtension } from "$lib/utils/annotation-extension";
  import { showToast } from "$lib/components/ui/Toast/index.svelte";

  const modes = [{ mode: "frames", label: "N frames" }, { mode: "last", label: "Last frame" }] as const;

  function save(value: AnnotationExtension) {
    void saveAnnotationExtension(getDriver(), value).catch(() => {
      showToast.error({ title: "Could not save annotation extension settings" });
    });
  }

  function setMode(mode: AnnotationExtension["mode"]) {
    save({ ...ui.annotationExtension, mode });
  }

  function commitFrames(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const frames = input.valueAsNumber;
    if (!Number.isSafeInteger(frames) || frames < 0) {
      input.value = String(ui.annotationExtension.frames);
      return;
    }
    if (frames !== ui.annotationExtension.frames) save({ ...ui.annotationExtension, frames });
  }
</script>

<span class="text-muted-foreground text-xs whitespace-nowrap">Extend annotation</span>

<fieldset class="bg-muted flex items-center gap-0.5 rounded-md border p-0.5">
  <legend class="sr-only">Extension mode</legend>
  {#each modes as option (option.mode)}
    <label class="cursor-pointer">
      <input
        type="radio"
        name="annotation-extension-mode"
        class="peer sr-only"
        checked={ui.annotationExtension.mode === option.mode}
        onchange={() => setMode(option.mode)}
      />
      <span class="text-muted-foreground peer-checked:bg-background peer-checked:text-primary peer-checked:shadow-xs peer-focus-visible:ring-ring block rounded-sm px-2 py-1 text-xs font-medium whitespace-nowrap peer-focus-visible:ring-2">
        {option.label}
      </span>
    </label>
  {/each}
</fieldset>

<label class="text-muted-foreground flex items-center gap-1.5 text-xs whitespace-nowrap has-disabled:opacity-50">
  <input
    type="number"
    min="0"
    step="1"
    aria-label="Number of additional frames"
    value={ui.annotationExtension.frames}
    disabled={ui.annotationExtension.mode === "last"}
    onchange={commitFrames}
    onkeydown={(event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.blur();
      }
    }}
    class="border-input bg-background focus-visible:ring-ring h-8 w-20 rounded-md border px-2 text-sm tabular-nums outline-none focus-visible:ring-2 disabled:cursor-not-allowed"
  />
  frames
</label>

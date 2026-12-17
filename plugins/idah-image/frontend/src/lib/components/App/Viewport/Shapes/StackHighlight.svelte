<script lang="ts">
  // ---------------------------------------------------------------------------
  // StackHighlight.svelte — Shared dashed outline for stacked annotation preview
  //
  // Wraps the shape-specific SVG element in a <g> with the common highlight
  // styling (white dashed stroke, non-scaling). Each shape component passes its
  // specific element (path, circle, ellipse, line) as child content.
  // ---------------------------------------------------------------------------
  let { children }: { children?: import("svelte").Snippet } = $props();
</script>

{#if children}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <g
    stroke="white"
    stroke-dasharray="6, 4"
    style:outline="none"
    pointer-events="none"
  >
    {@render children()}
  </g>
{/if}
<script lang="ts">
  import { media } from "$lib/state/media.svelte";
  import { ui } from "$lib/state/ui.svelte";
  import { viewport } from "$lib/state/viewport.svelte";

  let invScale = $derived(3 / viewport.workspace.transform.scale);
  let gridLightness = $derived(5 + (ui.gridBrightness / 100) * 80);
</script>

{#if ui.gridEnabled && ui.gridSize >= 5}
  <svg
    class="grid-overlay"
    width={media.width}
    height={media.height}
    style="position: absolute; top: 0; left: 0; pointer-events: none; z-index: 2;"
  >
    <defs>
      <pattern
        id="image-grid-pattern"
        width={ui.gridSize}
        height={ui.gridSize}
        patternUnits="userSpaceOnUse"
      >
        <path
          d="M {ui.gridSize} 0 L {ui.gridSize} {ui.gridSize} M 0 {ui.gridSize} L {ui.gridSize} {ui.gridSize}"
          stroke="hsl({ui.gridColorHue} 100% {gridLightness}% / {ui.gridOpacity / 100})"
          stroke-width={invScale}
          fill="none"
        />
      </pattern>
    </defs>
    <rect
      width={media.width}
      height={media.height}
      fill="url(#image-grid-pattern)"
    />
  </svg>
{/if}

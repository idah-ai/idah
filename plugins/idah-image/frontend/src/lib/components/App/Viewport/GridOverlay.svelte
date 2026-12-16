<script lang="ts">
  import { media } from "$lib/state/media.svelte";
  import { ui } from "$lib/state/ui.svelte";
  import { viewport } from "$lib/state/viewport.svelte";

  let invScale = $derived(3 / viewport.workspace.transform.scale);

  function hsla(hue: number, saturation: number, lightness: number, alpha: number): string {
    let h = ((hue % 360) + 360) % 360;
    const s = Math.max(0, Math.min(100, saturation)) / 100;
    const l = Math.max(0, Math.min(100, lightness)) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    const hp = h / 60;
    let r: number, g: number, b: number;
    if (hp < 1) { r = c; g = x; b = 0; }
    else if (hp < 2) { r = x; g = c; b = 0; }
    else if (hp < 3) { r = 0; g = c; b = x; }
    else if (hp < 4) { r = 0; g = x; b = c; }
    else if (hp < 5) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    return `rgba(${Math.round((r + m) * 255)},${Math.round((g + m) * 255)},${Math.round((b + m) * 255)},${alpha})`;
  }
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
          stroke={hsla(ui.gridColorHue, 100, 5 + (ui.gridBrightness / 100) * 80, ui.gridOpacity / 100)}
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

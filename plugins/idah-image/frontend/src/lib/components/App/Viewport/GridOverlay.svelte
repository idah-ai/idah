<script lang="ts">
  import { media } from "$lib/state/media.svelte";
  import { ui } from "$lib/state/ui.svelte";

  /**
   * Convert HSL values to an rgba() CSS string.
   * All ranges are 0‑based: hue 0..360, saturation 0..100, lightness 0..100, alpha 0..1.
   */
  function hsla(hue: number, saturation: number, lightness: number, alpha: number): string {
    let h = ((hue % 360) + 360) % 360;
    const s = Math.max(0, Math.min(100, saturation)) / 100;
    const l = Math.max(0, Math.min(100, lightness)) / 100;

    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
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

<svg
  class="grid-overlay"
  width={media.width}
  height={media.height}
  style="position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 2;"
>
  {#if ui.gridEnabled && ui.gridSize >= 5}
    <defs>
      <pattern id="image-grid-pattern" width={ui.gridSize} height={ui.gridSize} patternUnits="userSpaceOnUse">
        <!-- Single stroke at the chosen hue + brightness.
             0 brightness → dark tint, 50 → pure hue, 100 → light tint (color stays visible). -->
        <path
          d="M {ui.gridSize} 0 L {ui.gridSize} {ui.gridSize} M 0 {ui.gridSize} L {ui.gridSize} {ui.gridSize}"
          stroke={hsla(ui.gridColorHue, 85, 15 + (ui.gridBrightness / 100) * 70, ui.gridOpacity / 100)}
          stroke-width="1"
          fill="none"
        />
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#image-grid-pattern)" />
  {/if}
</svg>

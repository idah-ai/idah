<script lang="ts">
  // ---------------------------------------------------------------------------
  // AnnotationLabels.svelte — category name labels drawn on the canvas
  //
  // Rendered as ONE layer after every shape, rather than by each shape itself:
  // shapes are z-sorted, so a per-shape label would be painted over by later
  // shapes' fills — worst exactly in the dense overlapping case where labels
  // are most useful.
  //
  // Each label is centred horizontally on its shape's centre and sits just below
  // it (see labelCenterPx). Centring on the shape keeps the label attached to
  // irregular polygons, where the old bbox-corner anchor floated off into empty
  // space.
  //
  // An annotation with a label-config error (an unresolved category, or any
  // stored error such as a missing required property) renders a warning icon;
  // hovering it opens a card explaining every stored issue. A resolved category
  // keeps its text label below the icon.
  //
  // NOTE: Keep in sync with the idah-image copy. The video variant resolves its
  // centre per frame, so scrubbing moves labels with the interpolated shapes.
  // ---------------------------------------------------------------------------
  import { CircleAlertIcon } from "@lucide/svelte";

  import type { IAnnotationRecord } from "$idah/v2/types";
  import AnnotationIssues from "$lib/components/App/Error/_AnnotationIssues.svelte";
  import AnnotationLabelNotFound from "$lib/components/App/Error/AnnotationLabelNotFound.svelte";
  import * as HoverCard from "$lib/components/ui/HoverCard/index";
  import { hover } from "$lib/state/hover.svelte";
  import { media } from "$lib/state/media.svelte";
  import { selection } from "$lib/state/selection.svelte";
  import { ui } from "$lib/state/ui.svelte";
  import { viewport } from "$lib/state/viewport.svelte";
  import { annotationHasErrors, isAnnotationLabelVisible, labelCenterPx, resolveAnnotationLabel } from "$lib/utils/label";
  import { LABEL_FONT, wrapText } from "$lib/utils/text-wrap";

  type Props = { annotations: IAnnotationRecord[] };
  let { annotations }: Props = $props();

  // Screen-space constants. The label group is counter-scaled against the
  // viewport transform, so these stay physically constant at any zoom.
  const FONT_SIZE = 12;
  const LINE_HEIGHT = 14;
  const MAX_WIDTH = 200;

  let w = $derived(media.width);
  let h = $derived(media.height);
  let frame = $derived(viewport.video.displayedFrame.value);
  let invScale = $derived(1 / viewport.workspace.transform.scale);

  let labelHovered = $state<Record<string, boolean>>({});
  let labelCardOpen = $state<Record<string, boolean>>({});

  function isVisible(id: string): boolean {
    if (ui.labelVisibility === "always") return true;
    if (ui.labelVisibility === "never") return false;

    // "hover" — also keep the label alive while the cursor is on its own
    // warning icon or the open card; the icon sits on top of the shape and
    // would otherwise clear the shape hover that keeps the label rendered.
    return (
      hover.isHovered(id) ||
      selection.isAnnotationSelected(id) ||
      labelHovered[id] === true ||
      labelCardOpen[id] === true
    );
  }

  type PositionedLabel = {
    id: string;
    x: number;
    y: number;
    text: string;
    lines: string[];
    hasErrors: boolean;
    hasErrorIssues: boolean;
    annotation: IAnnotationRecord;
  };

  let labels = $derived.by<PositionedLabel[]>(() => {
    if (!w || !h) return [];

    const out: PositionedLabel[] = [];
    for (const ann of annotations) {
      const center = labelCenterPx(ann, w, h, frame);
      if (!center) continue;

      const label = resolveAnnotationLabel(ann);
      if (!label) continue;

      // The error icon is always shown for an error, whatever the label-visibility
      // setting; the category text follows the setting (an unresolved category has
      // no text — the icon carries the error).
      const hasErrors = annotationHasErrors(ann, label.unresolved);
      const showText = !label.unresolved && isAnnotationLabelVisible(label, ui.labelVisibility, isVisible(ann.id));
      if (!hasErrors && !showText) continue;

      out.push({
        id: ann.id,
        x: center[0],
        y: center[1],
        text: label.text,
        lines: showText ? wrapText(label.text, MAX_WIDTH, LABEL_FONT) : [],
        hasErrors,
        hasErrorIssues: (ann.label_config_issues ?? []).some((issue) => issue.severity === "error"),
        annotation: ann,
      });
    }
    return out;
  });
</script>

{#each labels as label (label.id)}
  <!--
    Counter-scale the whole group rather than multiplying each dimension by
    invScale: font size and line height then all stay screen-constant from a
    single place. The group is translated to the shape centre; the text hangs
    just below that origin — horizontally centred, top edge at the centre. The
    only positioning is the media-space centre, so the label holds the same spot
    on the shape at every zoom (a screen-space y offset would drift off small
    shapes when zoomed out).
  -->
  <g transform="translate({label.x} {label.y}) scale({invScale})">
    {#if label.hasErrors}
      <!--
        The card content is portaled to <body> by HoverCardPortal, so it escapes
        the SVG even though it is declared inside this <g>. Only the trigger
        lives in the SVG: the child snippet applies the trigger's props (pointer
        handlers, data-state) to this <g> instead of the default <a> element.
        pointer-events:all is required — the icon has fill="none", so the
        default visiblePainted would only make the thin stroke hoverable.
        translate(-8 0) centres the 16px icon on the shape centre, matching the
        text's horizontal centring.
      -->
      <HoverCard.Root openDelay={500} onOpenChange={(open) => (labelCardOpen[label.id] = open)}>
        <g
          role="button"
          tabindex="-1"
          transform="translate(-8 0)"
          style:pointer-events="all"
          style:cursor="help"
          onpointerenter={() => (labelHovered[label.id] = true)}
          onpointerleave={() => (labelHovered[label.id] = false)}
        >
          <HoverCard.Trigger>
            {#snippet child({ props })}
              <g {...props}>
                <CircleAlertIcon class="fill-destructive text-primary-foreground size-4" />
              </g>
            {/snippet}
          </HoverCard.Trigger>
        </g>

        <HoverCard.Content align="center" side="top">
          {#if label.hasErrorIssues}
            <AnnotationIssues annotations={[label.annotation]} />
          {:else}
            <AnnotationLabelNotFound displayName={label.text} />
          {/if}
        </HoverCard.Content>
      </HoverCard.Root>
    {/if}

    {#if label.lines.length > 0}
      <!--
        paint-order:stroke draws the outline behind the glyphs, which is what
        keeps the text readable over arbitrary video content. Same treatment as
        the rotation readout in BoundingBox/_BBoxHandler.svelte.
        pointer-events:none is essential — a label must never swallow a click
        meant for the shape beneath it.
      -->
      <text
        x={0}
        y={label.hasErrors ? 18 : 0}
        style:font-size="{FONT_SIZE}px"
        style:font-weight="bold"
        style:fill="#fff"
        style:text-anchor="middle"
        style:dominant-baseline="hanging"
        style:paint-order="stroke"
        style:stroke="rgba(0, 0, 0, 0.85)"
        style:stroke-width="3px"
        style:stroke-linecap="round"
        style:stroke-linejoin="round"
        style:pointer-events="none"
        style:user-select="none"
      >
        {#each label.lines as line, i (i)}
          <tspan x={0} dy={i === 0 ? 0 : LINE_HEIGHT}>{line}</tspan>
        {/each}
      </text>
    {/if}
  </g>
{/each}

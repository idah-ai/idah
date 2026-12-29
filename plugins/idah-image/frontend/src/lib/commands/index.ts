// ---------------------------------------------------------------------------
// commands/index.ts — Register all commands with the V2 driver
//
// Call this once when the driver is ready (e.g. on component mount).
// ---------------------------------------------------------------------------
import type { ICommandAction, IIdahDriverV2 } from "$idah/v2/types";

/** Noop action — returned when pre-conditions fail so the command is not stacked. */
export function noopAction(command: {
  name: string;
  modes: string[];
  shortcut: string | null;
  shortDescription: string | null;
  longDescription: string | null;
}): ICommandAction {
  return {
    command: { ...command },
    do() {},
    isCombinable() {
      return false;
    },
    combine(p) {
      return p;
    },
  };
}

import { register as registerViewportReset } from "./viewport/reset";
import { register as registerViewportZoomIn } from "./viewport/zoom-in";
import { register as registerViewportZoomOut } from "./viewport/zoom-out";

import { register as registerSelectionCenter } from "./selection/center";
import { register as registerSelectionCopy } from "./selection/copy";
import { register as registerSelectionCancelPlacement } from "./selection/cancel_placement";
import { register as registerSelectionDelete } from "./selection/delete";
import { register as registerSelectionPaste } from "./selection/paste";
import { register as registerSelectionBatchMove } from "./selection/batch_move";

import { register as registerNoteAdd } from "./note/add";

import { register as registerAnnotationAdd } from "./annotation/add";
import { register as registerAnnotationDelete } from "./annotation/delete";
import { register as registerAnnotationDeleteAll } from "./annotation/delete_all";
import { register as registerAnnotationPolygonAddPoint } from "./annotation/polygon.add_point.svelte";
import { register as registerAnnotationLineAddPoint } from "./annotation/line.add_point.svelte";
import { register as registerAnnotationToggleEditabilityAll } from "./annotation/toggle_editability_all";
import { register as registerAnnotationToggleVisibilityAll } from "./annotation/toggle_visibility_all";
import { register as registerAnnotationUpdate } from "./annotation/update";
import { register as registerAnnotationBulkUpdate } from "./annotation/bulk-update";
import { register as registerMaskFlush } from "./annotation/mask_shapes.flush";
import { register as registerMaskPolygonAddPoint } from "./annotation/mask_polygon.add_point";
import { register as registerMaskBrushRadiusIncrease } from "./annotation/mask_brush_radius_increase";
import { register as registerMaskBrushRadiusDecrease } from "./annotation/mask_brush_radius_decrease";
import { register as registerMaskToggleMode } from "./annotation/mask_toggle_mode";

import { register as registerToggleColorMode } from "./display/toggle-color-mode";
import { register as registerToggleDebugConsole } from "./display/toggle-debug-console";
import { register as registerToggleRenderMode } from "./display/toggle-render-mode";
import { register as registerSidebarTab } from "./sidebar/sidebar_tab";

import { register as registerCategoryDelete } from "./category/delete";
import { register as registerCategoryToggleEditability } from "./category/toggle_editability";
import { register as registerCategoryToggleVisibility } from "./category/toggle_visibility";
import { register as registerCategoryReuseLast } from "./category/reuse_last";

import { register as registerModeBoundingBox } from "./mode/bounding_box";
import { register as registerModeCircle } from "./mode/circle";
import { register as registerModeEllipse } from "./mode/ellipse";
import { register as registerModeLine } from "./mode/line";
import { register as registerModePolygon } from "./mode/polygon";
import { register as registerModeSelect } from "./mode/select";
import { register as registerModeMaskBrush } from "./mode/mask_brush";
import { register as registerModeMaskPolygon } from "./mode/mask_polygon";
import { register as registerCoverageMaskClear } from "./coverage-mask/clear";
import { register as registerCoverageMaskAdd } from "./coverage-mask/add";
import { register as registerCoverageMaskRemove } from "./coverage-mask/remove";
import { register as registerCoverageMaskDraw } from "./coverage-mask/draw";
import { register as registerCoverageMaskSetMode } from "./coverage-mask/set-mode";
import { register as registerCoverageMaskExit } from "./coverage-mask/exit";
import { register as registerCoverageMaskToggleVisibility } from "./coverage-mask/toggle-visibility";
import { register as registerSnapMagneticToggle } from "./snap/magnetic_toggle";
import { register as registerHistoryToggle } from "./history/toggle";
import { IMAGE_BOUNDING_BOX, IMAGE_CIRCLE, IMAGE_ELLIPSE, IMAGE_LINE, IMAGE_POLYGON, IMAGE_MASK } from "$lib/types";
import { hasConfig } from "$idah/v2/utils";

/**
 * Register all commands on the given V2 driver.
 * Safe to call multiple times (the V2 command manager throws on duplicate
 * registration, so consumers should call this only once).
 */
export function registerAllCommands(driver: IIdahDriverV2): void {
  // ── Viewport ─────────────────────────────────────────────────────────
  registerViewportReset(driver);
  registerViewportZoomIn(driver);
  registerViewportZoomOut(driver);

  // ── Selection ─────────────────────────────────────────────────────────
  registerSelectionDelete(driver);
  registerSelectionCenter(driver);
  registerSelectionCopy(driver);
  registerSelectionCancelPlacement(driver);
  registerSelectionBatchMove(driver);
  registerSelectionPaste(driver);

  // ── Note ──────────────────────────────────────────────────────────────
  registerNoteAdd(driver);

  // ── Annotation ────────────────────────────────────────────────────────
  registerAnnotationAdd(driver);
  registerAnnotationDelete(driver);
  registerAnnotationDeleteAll(driver);
  registerAnnotationToggleVisibilityAll(driver);
  registerAnnotationToggleEditabilityAll(driver);
  registerAnnotationPolygonAddPoint(driver);
  registerAnnotationLineAddPoint(driver);
  registerAnnotationUpdate(driver);
  registerAnnotationBulkUpdate(driver);
  if (hasConfig(driver, IMAGE_MASK)) {
    registerMaskFlush(driver);
    registerMaskPolygonAddPoint(driver);
    registerMaskBrushRadiusIncrease(driver);
    registerMaskBrushRadiusDecrease(driver);
    registerMaskToggleMode(driver);
  }

  registerCategoryToggleEditability(driver);
  registerCategoryToggleVisibility(driver);
  registerCategoryDelete(driver);
  registerCategoryReuseLast(driver);

  // ── Mode ──────────────────────────────────────────────────────

  registerModeSelect(driver);
  if (hasConfig(driver, IMAGE_BOUNDING_BOX)) registerModeBoundingBox(driver);
  if (hasConfig(driver, IMAGE_POLYGON)) registerModePolygon(driver);
  if (hasConfig(driver, IMAGE_CIRCLE)) registerModeCircle(driver);
  if (hasConfig(driver, IMAGE_ELLIPSE)) registerModeEllipse(driver);
  if (hasConfig(driver, IMAGE_LINE)) registerModeLine(driver);
  if (hasConfig(driver, IMAGE_MASK)) {
    registerModeMaskBrush(driver);
    registerModeMaskPolygon(driver);
  }

  // ── Coverage mask (Done Area) ────────────────────────────────────────
  registerCoverageMaskClear(driver);
  registerCoverageMaskDraw(driver);
  registerCoverageMaskAdd(driver);
  registerCoverageMaskRemove(driver);
  registerCoverageMaskSetMode(driver);
  registerCoverageMaskExit(driver);
  registerCoverageMaskToggleVisibility(driver);

  // ── UI / Display ─────────────────────────────────────────────────────
  registerToggleColorMode(driver);
  registerToggleDebugConsole(driver);
  registerToggleRenderMode(driver);
  registerSidebarTab(driver);

  // ── Snap ─────────────────────────────────────────────────────────────
  registerSnapMagneticToggle(driver);

  // ── History ───────────────────────────────────────────────────────────
  registerHistoryToggle(driver);
}

// ---------------------------------------------------------------------------
// settings.ts — Register video-specific settings with the V2 driver
//
// Called once on init(driver). Contributes the sliders/options shown in the
// core topbar Settings menu. Sliders preview changes in the UI state and
// persist the final value when the editor commits it.
// ---------------------------------------------------------------------------
import type { IIdahDriverV2 } from "$idah/v2/types";
import type { LabelVisibility } from "./state/ui.svelte";
import { ui } from "./state/ui.svelte";
import { normalizeAnnotationExtension, type AnnotationExtension } from "./utils/annotation-extension";

// Account-settings key for the persisted category label visibility.
const CATEGORY_LABEL_VISIBILITY_KEY = "annotation:category.label-visibility";
const ANNOTATION_OPACITY_KEY = "annotation-opacity";
const ANNOTATION_EXTENSION_KEY = "annotation:extension";
const ANNOTATION_OPACITY_DEFAULT = 100;

const VIDEO_DEFAULTS = {
  "video-opacity": 100,
  "video-contrast": 0,
  "video-brightness": 0,
  "video-saturation": 0,
  "video-gamma": 0,
  "video-hue": 0,
} as const;

export async function saveAnnotationExtension(driver: IIdahDriverV2, extension: AnnotationExtension): Promise<void> {
  const value = normalizeAnnotationExtension(extension);
  ui.annotationExtension = value;
  await driver.accountSettings.upsert(ANNOTATION_EXTENSION_KEY, value);
}

export function registerSettings(driver: IIdahDriverV2): void {
  // NOTE: these descriptors are NOT type-checked here — the setting types are
  // kept only in core (not duplicated into this plugin). The canonical shape
  // (type/min/max/step/options/get/set) lives in core's plugin/v2/types.ts;
  // core validates and renders by `type`. See the note in $idah/v2/types.ts.
  driver.settings.register({
    collect: () => [
      {
        section: "idah-video",
        items: [
          // ── Video Display ──────────────────────────────────────────────────
          {
            type: "slider",
            key: "video-opacity",
            label: "Opacity",
            description: "Fade the video image. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-opacity"],
            min: 0,
            max: 100,
            step: 1,
            get: () => ui.videoOpacity,
            set: (v: number) => (ui.videoOpacity = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("video-opacity", v, VIDEO_DEFAULTS["video-opacity"]),
          },
          {
            type: "slider",
            key: "video-contrast",
            label: "Contrast",
            description:
              "Adjust the video image contrast. 0 is normal; -100 is fully gray; +100 is double the contrast. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-contrast"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.videoContrast,
            set: (v: number) => (ui.videoContrast = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("video-contrast", v, VIDEO_DEFAULTS["video-contrast"]),
          },
          {
            type: "slider",
            key: "video-brightness",
            label: "Brightness",
            description:
              "Adjust the video image brightness. 0 is normal; -100 is fully black; +100 is double the brightness. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-brightness"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.videoBrightness,
            set: (v: number) => (ui.videoBrightness = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("video-brightness", v, VIDEO_DEFAULTS["video-brightness"]),
          },
          {
            type: "slider",
            key: "video-saturation",
            label: "Saturation",
            description:
              "Adjust the video color saturation. 0 is normal; -100 is grayscale; +100 is double the saturation. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-saturation"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.videoSaturation,
            set: (v: number) => (ui.videoSaturation = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("video-saturation", v, VIDEO_DEFAULTS["video-saturation"]),
          },
          {
            type: "slider",
            key: "video-gamma",
            label: "Gamma",
            description:
              "Adjust the video gamma correction. 0 is normal; negative values brighten shadows; positive values deepen shadows. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-gamma"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.videoGamma,
            set: (v: number) => (ui.videoGamma = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("video-gamma", v, VIDEO_DEFAULTS["video-gamma"]),
          },
          {
            type: "slider",
            key: "video-hue",
            label: "Hue",
            description:
              "Rotate the video hue. 0 is normal; -100 shifts hues -180°; +100 shifts hues +180°. Saved for this entry in this browser.",
            subSection: "Video",
            default: VIDEO_DEFAULTS["video-hue"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.videoHue,
            set: (v: number) => (ui.videoHue = v),
            persist: (v: number) => driver.accountSettings.upsertForEntry("video-hue", v, VIDEO_DEFAULTS["video-hue"]),
          },
          {
            type: "options",
            key: "render-mode",
            label: "Render Mode",
            description: "Switch between bilinear (smooth) and nearest-neighbor (pixelated) rendering for the video.",
            subSection: "Video",
            default: "bilinear",
            options: [
              { value: "bilinear", label: "Smooth" },
              { value: "nearest-neighbor", label: "Pixelated" },
            ],
            // Route through the command so the shortcut/palette and this menu
            // share one mutation path; the command fires settings.invalidate().
            get: () => ui.renderMode,
            set: (v: string) => driver.command.call("idah-video:ui.toggle-render-mode", { value: v }),
          },
          {
            type: "options",
            key: "time-display",
            label: "Time Display",
            description: "Switch between showing frame numbers and time (m:ss.ff) on the timeline ruler.",
            subSection: "Timeline",
            options: [
              { value: "frames", label: "Frames" },
              { value: "time", label: "Time" },
            ],
            get: () => ui.timeDisplay,
            set: (v: string) => driver.command.call("idah-video:ui.toggle-time-display", { value: v }),
          },
          // ── Grid ──────────────────────────────────────────────────────
          {
            type: "switch",
            key: "grid-enabled",
            label: "Grid",
            subSection: "Grid",
            subSectionHeader: true,
            default: false,
            get: () => ui.gridEnabled,
            set: (v: boolean) => (ui.gridEnabled = v),
          },
          {
            type: "slider",
            key: "grid-size",
            label: "Size",
            description: "Grid cell size in pixels. Anchored to the media so it scales with zoom.",
            subSection: "Grid",
            default: 100,
            min: 5,
            max: 1000,
            step: 5,
            disabled: () => !ui.gridEnabled,
            get: () => ui.gridSize,
            set: (v: number) => (ui.gridSize = v),
          },
          {
            type: "slider",
            key: "grid-opacity",
            label: "Opacity",
            description: "Grid line opacity.",
            subSection: "Grid",
            default: 50,
            min: 0,
            max: 100,
            step: 1,
            disabled: () => !ui.gridEnabled,
            get: () => ui.gridOpacity,
            set: (v: number) => (ui.gridOpacity = v),
          },
          {
            type: "slider",
            key: "grid-color-hue",
            label: "Color",
            description: "Hue of the grid lines. 0=red, 120=green, 210=blue.",
            subSection: "Grid",
            default: 210,
            min: 0,
            max: 360,
            step: 1,
            disabled: () => !ui.gridEnabled,
            get: () => ui.gridColorHue,
            set: (v: number) => (ui.gridColorHue = v),
          },
          {
            type: "slider",
            key: "grid-brightness",
            label: "Brightness",
            description: "How light or dark the grid appears. 0=very dark, 50=pure color, 100=light tint.",
            subSection: "Grid",
            default: 50,
            min: 0,
            max: 100,
            step: 1,
            disabled: () => !ui.gridEnabled,
            get: () => ui.gridBrightness,
            set: (v: number) => (ui.gridBrightness = v),
          },
          // ── Annotations ──────────────────────────────────────────────
          {
            type: "slider",
            key: ANNOTATION_OPACITY_KEY,
            label: "Opacity",
            description:
              "Fade the fill of annotations — the border stroke stays fully visible. Shared across image and video entries.",
            subSection: "Annotations",
            default: ANNOTATION_OPACITY_DEFAULT,
            min: 0,
            max: 100,
            step: 1,
            get: () => ui.annotationOpacity,
            set: (v: number) => (ui.annotationOpacity = v),
            persist: (v: number) => driver.accountSettings.upsertShared(ANNOTATION_OPACITY_KEY, v),
          },
          {
            type: "options",
            key: "color-mode",
            label: "Color Mode",
            description: "Switch between category-based colors and random colors for annotations.",
            subSection: "Annotations",
            default: "category",
            options: [
              { value: "category", label: "Category" },
              { value: "random", label: "Random" },
            ],
            get: () => ui.colorMode,
            set: (v: string) => driver.command.call("idah-video:ui.toggle-color-mode", { value: v }),
          },
          {
            type: "options",
            key: "label-visibility",
            label: "Category label",
            description:
              "Show each annotation's category name on the canvas — always, only while hovered or selected, or never. Saved to your account.",
            subSection: "Annotations",
            default: "never",
            options: [
              { value: "always", label: "On" },
              { value: "hover", label: "On hover" },
              { value: "never", label: "Off" },
            ],
            // Set directly rather than through a command: unlike the other
            // options this has no shortcut or palette entry, so the popover is
            // the only mutation path and core emits the change after set().
            // Persist in the active plugin namespace; hydrateSettings() seeds it on init.
            get: () => ui.labelVisibility,
            set: (v: string) => {
              ui.labelVisibility = v as LabelVisibility;
              void driver.accountSettings.upsert(CATEGORY_LABEL_VISIBILITY_KEY, v);
            },
          },
        ],
      },
    ],
  });
}

// Core loads preferences before init. Always apply defaults so a prior entry
// cannot leave values behind when the plugin is reused.
export function hydrateSettings(driver: IIdahDriverV2): void {
  const settings = driver.accountSettings;
  ui.videoOpacity = savedSlider(settings.getForEntry?.("video-opacity"), VIDEO_DEFAULTS["video-opacity"], 0);
  ui.videoContrast = savedSlider(settings.getForEntry?.("video-contrast"), VIDEO_DEFAULTS["video-contrast"], -100);
  ui.videoBrightness = savedSlider(
    settings.getForEntry?.("video-brightness"),
    VIDEO_DEFAULTS["video-brightness"],
    -100,
  );
  ui.videoSaturation = savedSlider(
    settings.getForEntry?.("video-saturation"),
    VIDEO_DEFAULTS["video-saturation"],
    -100,
  );
  ui.videoGamma = savedSlider(settings.getForEntry?.("video-gamma"), VIDEO_DEFAULTS["video-gamma"], -100);
  ui.videoHue = savedSlider(settings.getForEntry?.("video-hue"), VIDEO_DEFAULTS["video-hue"], -100);
  ui.annotationOpacity = savedSlider(settings.getShared?.(ANNOTATION_OPACITY_KEY), ANNOTATION_OPACITY_DEFAULT, 0);

  const v = driver.accountSettings.get<LabelVisibility>(CATEGORY_LABEL_VISIBILITY_KEY);
  ui.labelVisibility = v === "always" || v === "hover" ? v : "never";
  ui.annotationExtension = normalizeAnnotationExtension(settings.get(ANNOTATION_EXTENSION_KEY));
}

function savedSlider(value: unknown, fallback: number, min: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= 100 ? value : fallback;
}

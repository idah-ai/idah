// ---------------------------------------------------------------------------
// settings.ts — Register image-specific settings with the V2 driver
//
// Called once on init(driver). Contributes the sliders/options shown in the
// core topbar Settings menu. Sliders preview changes in the UI state and
// persist the final value when the editor commits it.
// ---------------------------------------------------------------------------
import type { IIdahDriverV2 } from "$idah/v2/types";
import type { LabelVisibility } from "./state/ui.svelte";
import { ui } from "./state/ui.svelte";

// Account-settings key for the persisted category label visibility.
const CATEGORY_LABEL_VISIBILITY_KEY = "annotation:category.label-visibility";
const ANNOTATION_OPACITY_KEY = "annotation-opacity";
const ANNOTATION_OPACITY_DEFAULT = 100;

const IMAGE_DEFAULTS = {
  "image-opacity": 100,
  "image-contrast": 0,
  "image-brightness": 0,
  "image-saturation": 0,
  "image-gamma": 0,
  "image-hue": 0,
} as const;

export function registerSettings(driver: IIdahDriverV2): void {
  // NOTE: these descriptors are NOT type-checked here — the setting types are
  // kept only in core (not duplicated into this plugin). The canonical shape
  // (type/min/max/step/options/get/set) lives in core's plugin/v2/types.ts;
  // core validates and renders by `type`. See the note in $idah/v2/types.ts.
  driver.settings.register({
    collect: () => [
      {
        section: "idah-image",
        items: [
          // ── Image ───────────────────────────────────────────────────
          {
            type: "slider",
            key: "image-opacity",
            label: "Opacity",
            description: "Fade the image. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-opacity"],
            min: 0,
            max: 100,
            step: 1,
            get: () => ui.imageOpacity,
            set: (v: number) => (ui.imageOpacity = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("image-opacity", v, IMAGE_DEFAULTS["image-opacity"]),
          },
          {
            type: "slider",
            key: "image-contrast",
            label: "Contrast",
            description:
              "Adjust the image contrast. 0 is normal; -100 is fully gray; +100 is double the contrast. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-contrast"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.imageContrast,
            set: (v: number) => (ui.imageContrast = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("image-contrast", v, IMAGE_DEFAULTS["image-contrast"]),
          },
          {
            type: "slider",
            key: "image-brightness",
            label: "Brightness",
            description:
              "Adjust the image brightness. 0 is normal; -100 is fully black; +100 is double the brightness. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-brightness"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.imageBrightness,
            set: (v: number) => (ui.imageBrightness = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("image-brightness", v, IMAGE_DEFAULTS["image-brightness"]),
          },
          {
            type: "slider",
            key: "image-saturation",
            label: "Saturation",
            description:
              "Adjust the color saturation. 0 is normal; -100 is grayscale; +100 is double the saturation. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-saturation"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.imageSaturation,
            set: (v: number) => (ui.imageSaturation = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("image-saturation", v, IMAGE_DEFAULTS["image-saturation"]),
          },
          {
            type: "slider",
            key: "image-gamma",
            label: "Gamma",
            description:
              "Adjust the image gamma correction. 0 is normal; negative values brighten shadows; positive values deepen shadows. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-gamma"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.imageGamma,
            set: (v: number) => (ui.imageGamma = v),
            persist: (v: number) =>
              driver.accountSettings.upsertForEntry("image-gamma", v, IMAGE_DEFAULTS["image-gamma"]),
          },
          {
            type: "slider",
            key: "image-hue",
            label: "Hue",
            description:
              "Rotate the image hue. 0 is normal; -100 shifts hues -180°; +100 shifts hues +180°. Saved for this entry in this browser.",
            subSection: "Image",
            default: IMAGE_DEFAULTS["image-hue"],
            min: -100,
            max: 100,
            step: 1,
            get: () => ui.imageHue,
            set: (v: number) => (ui.imageHue = v),
            persist: (v: number) => driver.accountSettings.upsertForEntry("image-hue", v, IMAGE_DEFAULTS["image-hue"]),
          },
          {
            type: "options",
            key: "render-mode",
            label: "Render Mode",
            description: "Switch between bilinear (smooth) and nearest-neighbor (pixelated) rendering for the image.",
            subSection: "Image",
            default: "bilinear",
            options: [
              { value: "bilinear", label: "Smooth" },
              { value: "nearest-neighbor", label: "Pixelated" },
            ],
            get: () => ui.renderMode,
            set: (v: string) => driver.command.call("idah-image:ui.toggle-render-mode", { value: v }),
          },
          // ── Grid ──────────────────────────────────────────────────────
          {
            type: "switch",
            key: "grid-enabled",
            label: "Show grid",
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
              "Fade the fill of annotations (and mask overlays) — the border stroke stays fully visible. Shared across image and video entries.",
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
            set: (v: string) => driver.command.call("idah-image:ui.toggle-color-mode", { value: v }),
          },
          {
            type: "options",
            key: "label-visibility",
            label: "Category Label",
            description:
              "Show each annotation's category name on the canvas — always, only while hovered or selected, or never. Saved to your account.",
            subSection: "Annotations",
            default: "never",
            options: [
              { value: "always", label: "On" },
              { value: "hover", label: "On hover" },
              { value: "never", label: "Off" },
            ],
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
  ui.imageOpacity = savedSlider(settings.getForEntry?.("image-opacity"), IMAGE_DEFAULTS["image-opacity"], 0);
  ui.imageContrast = savedSlider(settings.getForEntry?.("image-contrast"), IMAGE_DEFAULTS["image-contrast"], -100);
  ui.imageBrightness = savedSlider(
    settings.getForEntry?.("image-brightness"),
    IMAGE_DEFAULTS["image-brightness"],
    -100,
  );
  ui.imageSaturation = savedSlider(
    settings.getForEntry?.("image-saturation"),
    IMAGE_DEFAULTS["image-saturation"],
    -100,
  );
  ui.imageGamma = savedSlider(settings.getForEntry?.("image-gamma"), IMAGE_DEFAULTS["image-gamma"], -100);
  ui.imageHue = savedSlider(settings.getForEntry?.("image-hue"), IMAGE_DEFAULTS["image-hue"], -100);
  ui.annotationOpacity = savedSlider(settings.getShared?.(ANNOTATION_OPACITY_KEY), ANNOTATION_OPACITY_DEFAULT, 0);

  const v = driver.accountSettings.get<LabelVisibility>(CATEGORY_LABEL_VISIBILITY_KEY);
  ui.labelVisibility = v === "always" || v === "hover" ? v : "never";
}

function savedSlider(value: unknown, fallback: number, min: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= 100 ? value : fallback;
}

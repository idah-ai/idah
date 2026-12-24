import { describe, expect, it, vi } from "vitest";
import type { IIdahDriverV2 } from "$idah/v2/types";
import { hydrateSettings, registerSettings } from "./settings";
import { ui } from "./state/ui.svelte";

describe("video settings", () => {
  it("hydrates saved values and restores defaults when opening an entry without preferences", () => {
    const accountSettings = {
      get: vi.fn(),
      getForEntry: vi.fn((key: string) => (key === "video-brightness" ? -25 : undefined)),
      getShared: vi.fn().mockReturnValue(0),
    };
    const driver = { accountSettings } as unknown as IIdahDriverV2;

    hydrateSettings(driver);
    expect(ui.videoBrightness).toBe(-25);
    expect(ui.annotationOpacity).toBe(0);

    accountSettings.getForEntry.mockReturnValue(undefined);
    hydrateSettings(driver);
    expect(ui.videoBrightness).toBe(0);
    expect(ui.annotationOpacity).toBe(0);
  });

  it("previews sliders locally and persists committed values to their respective scopes", async () => {
    const register = vi.fn();
    const accountSettings = { upsertForEntry: vi.fn(), upsertShared: vi.fn() };
    registerSettings({ settings: { register }, accountSettings } as unknown as IIdahDriverV2);
    const [{ items }] = register.mock.calls[0][0].collect();

    const defaults = { opacity: 100, contrast: 0, brightness: 0, saturation: 0, gamma: 0, hue: 0 };
    for (const [key, defaultValue] of Object.entries(defaults)) {
      const slider = items.find((item: { key: string }) => item.key === `video-${key}`);
      expect(slider.default).toBe(defaultValue);
      slider.set(30);
      expect(slider.get()).toBe(30);
      expect(accountSettings.upsertForEntry).not.toHaveBeenCalledWith(`video-${key}`, 30, defaultValue);
      await slider.persist(30);
      expect(accountSettings.upsertForEntry).toHaveBeenCalledWith(`video-${key}`, 30, defaultValue);
    }

    const opacity = items.find((item: { key: string }) => item.key === "annotation-opacity");
    expect(opacity.default).toBe(100);
    opacity.set(0);
    expect(opacity.get()).toBe(0);
    expect(accountSettings.upsertShared).not.toHaveBeenCalled();
    await opacity.persist(0);
    expect(accountSettings.upsertShared).toHaveBeenCalledWith("annotation-opacity", 0);
  });
});

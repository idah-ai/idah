import { beforeEach, describe, expect, it, vi } from "vitest";

const { list, upsert } = vi.hoisted(() => ({ list: vi.fn(), upsert: vi.fn() }));

vi.mock("@/data/model/setting/account_setting/record", () => ({
  commandShortcutKey: "command:shortcut",
  accountSettingBackendDataSource: { list, upsert },
}));

import { AccountSettingsManager } from "./account-settings-manager.svelte";

describe("AccountSettingsManager", () => {
  beforeEach(() => {
    list.mockReset();
    upsert.mockReset();
  });

  it("persists settings in its constructor-provided plugin namespace", async () => {
    upsert.mockResolvedValue({ data: { id: "setting-1", value: true } });
    const settings = new AccountSettingsManager("idah-video");

    await settings.upsert("show-timeline", true);

    expect(upsert).toHaveBeenCalledWith("show-timeline", true, "idah-video");
  });

  it("keeps settings isolated between modalities", async () => {
    upsert.mockImplementation(async (_key: string, value: unknown) => ({ data: { id: "setting-1", value } }));
    const videoSettings = new AccountSettingsManager("idah-video");
    const imageSettings = new AccountSettingsManager("idah-image");

    await videoSettings.upsert("show-timeline", true);

    expect(videoSettings.get<boolean>("show-timeline")).toBe(true);
    expect(imageSettings.get<boolean>("show-timeline")).toBeUndefined();
  });

  it("round-trips nested JSONB values through a typed read", async () => {
    const preferences = { fontSize: 14, sections: [{ name: "editor", visible: true }] };
    upsert.mockResolvedValue({ data: { id: "setting-1", value: preferences } });
    const settings = new AccountSettingsManager("idah-video");

    await settings.upsert("preferences", preferences);

    expect(settings.get<typeof preferences>("preferences")).toEqual(preferences);
  });

  it("persists shortcut overrides in its plugin namespace", async () => {
    upsert.mockImplementation(async (_key: string, value: unknown) => ({ data: { id: "setting-1", value } }));
    const settings = new AccountSettingsManager("idah-video");

    await settings.setShortcut("timeline.play", "K");
    await settings.resetShortcut("timeline.play");
    await settings.resetAll();

    expect(upsert).toHaveBeenNthCalledWith(1, "command:shortcut", { "timeline.play": "K" }, "idah-video");
    expect(upsert).toHaveBeenNthCalledWith(2, "command:shortcut", {}, "idah-video");
    expect(upsert).toHaveBeenNthCalledWith(3, "command:shortcut", {}, "idah-video");
  });

  it("hydrates only the active modality's shortcuts into the stable override map", async () => {
    list.mockResolvedValue({
      data: [
        { id: "video", key: "command:shortcut", plugin: "idah-video", value: { "timeline.play": "K" } },
        { id: "image", key: "command:shortcut", plugin: "idah-image", value: { "canvas.zoom": "Z" } },
      ],
    });
    const settings = new AccountSettingsManager("idah-video");
    const overrides = settings.getShortcutOverrides();

    await settings.load("account-1");

    expect(settings.getShortcutOverrides()).toBe(overrides);
    expect(overrides).toEqual({ "timeline.play": "K" });
    expect(settings.get<Record<string, string>>("command:shortcut")).toEqual({ "timeline.play": "K" });
  });

  it("loads current-entry settings and shares account opacity across modalities", async () => {
    list.mockImplementation(async ({ filters }) => ({
      data: filters.entry_id
        ? [{ id: "entry-setting", key: "video-opacity", plugin: "idah-video", value: 35 }]
        : [{ id: "shared-setting", key: "annotation-opacity", plugin: "", value: 0 }],
    }));
    const video = new AccountSettingsManager("idah-video", "video-entry");
    const image = new AccountSettingsManager("idah-image", "image-entry");

    await Promise.all([video.load("account-1"), image.load("account-1")]);

    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { account_id: "account-1", entry_id: "video-entry" } }),
    );
    expect(video.getForEntry<number>("video-opacity")).toBe(35);
    expect(image.getForEntry<number>("video-opacity")).toBeUndefined();
    expect(video.getShared<number>("annotation-opacity")).toBe(0);
    expect(image.getShared<number>("annotation-opacity")).toBe(0);
  });

  it("writes entry media and shared annotation opacity to the correct scopes", async () => {
    upsert.mockImplementation(async (_key: string, value: unknown) => ({ data: { id: "setting", value } }));
    const video = new AccountSettingsManager("idah-video", "video-entry");

    await video.upsertForEntry("video-opacity", 35);
    await video.upsertShared("annotation-opacity", 0);

    expect(upsert).toHaveBeenCalledWith("video-opacity", 35, "idah-video", { entryId: "video-entry", keepalive: true });
    expect(upsert).toHaveBeenCalledWith("annotation-opacity", 0, "", { keepalive: true });
  });
});

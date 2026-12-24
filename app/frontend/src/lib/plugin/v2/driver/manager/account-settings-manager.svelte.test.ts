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
    localStorage.clear();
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

  it("shares account opacity across modalities and requests account settings once", async () => {
    list.mockResolvedValue({
      data: [{ id: "shared-setting", key: "annotation-opacity", plugin: "", value: 0 }],
    });
    const video = new AccountSettingsManager("idah-video", "video-entry");
    const image = new AccountSettingsManager("idah-image", "image-entry");

    await video.load("account-1");
    expect(list).toHaveBeenCalledExactlyOnceWith({ filters: { account_id: "account-1" }, noCache: true });
    await image.load("account-1");

    expect(video.getShared<number>("annotation-opacity")).toBe(0);
    expect(image.getShared<number>("annotation-opacity")).toBe(0);
  });

  it("saves entry values in this browser without calling the API", async () => {
    list.mockResolvedValue({ data: [] });
    const settings = new AccountSettingsManager("idah-video", "video-entry");
    await settings.load("account-1");

    await settings.upsertForEntry("video-opacity", 35, 100);

    expect(upsert).not.toHaveBeenCalled();
    expect(settings.getForEntry<number>("video-opacity")).toBe(35);

    const reopened = new AccountSettingsManager("idah-video", "video-entry");
    const other = new AccountSettingsManager("idah-video", "other-entry");
    await Promise.all([reopened.load("account-1"), other.load("account-1")]);
    expect(reopened.getForEntry<number>("video-opacity")).toBe(35);
    expect(other.getForEntry<number>("video-opacity")).toBeUndefined();
  });

  it("loads entry values even when the account settings request fails", async () => {
    list.mockResolvedValueOnce({ data: [] });
    const settings = new AccountSettingsManager("idah-video", "video-entry");
    await settings.load("account-1");
    await settings.upsertForEntry("video-opacity", 35, 100);

    list.mockRejectedValue(new Error("offline"));
    const reopened = new AccountSettingsManager("idah-video", "video-entry");

    await expect(reopened.load("account-1")).rejects.toThrow("offline");
    expect(reopened.getForEntry<number>("video-opacity")).toBe(35);
  });

  it("clears the previous entry values when reloading for another account", async () => {
    list.mockResolvedValue({ data: [] });
    const settings = new AccountSettingsManager("idah-video", "video-entry");
    await settings.load("account-1");
    await settings.upsertForEntry("video-opacity", 35, 100);

    await settings.load("account-2");

    expect(settings.getForEntry<number>("video-opacity")).toBeUndefined();
  });

  it("rejects an entry value when there is no active entry", async () => {
    await expect(new AccountSettingsManager("idah-video").upsertForEntry("video-opacity", 35, 100)).rejects.toThrow(
      "active entry",
    );
  });

  it("still saves annotation opacity through the API", async () => {
    upsert.mockImplementation(async (_key: string, value: unknown) => ({ data: { id: "setting", value } }));
    const settings = new AccountSettingsManager("idah-video", "video-entry");

    const saved = settings.upsertShared("annotation-opacity", 0);
    settings.flushShared();
    await saved;

    expect(upsert).toHaveBeenCalledExactlyOnceWith("annotation-opacity", 0, "", { keepalive: true });
    expect(settings.getShared<number>("annotation-opacity")).toBe(0);
  });
});

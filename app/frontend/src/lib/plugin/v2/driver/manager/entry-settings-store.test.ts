import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EntrySettingsStore, MAX_ENTRIES } from "./entry-settings-store";

const KEY = "idah:entry-settings:account-1";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void items.set(key, value)),
  };
}

describe("EntrySettingsStore", () => {
  let storage: ReturnType<typeof memoryStorage>;

  const saved = () => JSON.parse(storage.getItem(KEY) ?? "null")?.entries;

  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("writes nothing for an entry left at its defaults", () => {
    const store = new EntrySettingsStore("account-1");

    expect(store.open("entry-a")).toEqual({});
    store.set("entry-a", "video-contrast", 0, 0);

    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("stores only the values that differ from their default", () => {
    const store = new EntrySettingsStore("account-1");

    store.set("entry-a", "video-contrast", 40, 0);
    store.set("entry-a", "video-opacity", 100, 100);

    expect(JSON.parse(storage.getItem(KEY)!)).toEqual({ v: 1, entries: { "entry-a": { "video-contrast": 40 } } });
    expect(new EntrySettingsStore("account-1").open("entry-a")).toEqual({ "video-contrast": 40 });
  });

  it("removes a value set back to its default, then the entry once it is empty", () => {
    const store = new EntrySettingsStore("account-1");
    store.set("entry-a", "video-contrast", 40, 0);
    store.set("entry-a", "video-hue", 10, 0);

    store.set("entry-a", "video-contrast", 0, 0);
    expect(saved()).toEqual({ "entry-a": { "video-hue": 10 } });

    store.set("entry-a", "video-hue", 0, 0);
    expect(saved()).toEqual({});
  });

  it("evicts the least recently used entry past the limit", () => {
    const store = new EntrySettingsStore("account-1");
    for (let i = 0; i <= MAX_ENTRIES; i++) store.set(`entry-${i}`, "video-hue", 10, 0);

    const ids = Object.keys(saved());
    expect(ids).toHaveLength(MAX_ENTRIES);
    expect(ids).not.toContain("entry-0");
    expect(ids.at(-1)).toBe(`entry-${MAX_ENTRIES}`);
  });

  it("protects a reopened or edited entry from eviction", () => {
    const store = new EntrySettingsStore("account-1");
    for (let i = 0; i < MAX_ENTRIES; i++) store.set(`entry-${i}`, "video-hue", 10, 0);

    store.open("entry-0");
    store.set("entry-1", "video-hue", 20, 0);
    store.set("entry-new", "video-hue", 10, 0);

    const ids = Object.keys(saved());
    expect(ids).toHaveLength(MAX_ENTRIES);
    expect(ids).toEqual(expect.arrayContaining(["entry-0", "entry-1", "entry-new"]));
    expect(ids).not.toContain("entry-2");
  });

  it("keeps accounts separate", () => {
    new EntrySettingsStore("account-1").set("entry-a", "video-hue", 10, 0);

    expect(new EntrySettingsStore("account-2").open("entry-a")).toEqual({});
  });

  it("keeps the changes of two tabs writing in turn", () => {
    const first = new EntrySettingsStore("account-1");
    const second = new EntrySettingsStore("account-1");

    first.set("entry-a", "video-hue", 10, 0);
    second.set("entry-b", "video-hue", 20, 0);
    first.set("entry-a", "video-contrast", 30, 0);
    second.set("entry-a", "video-gamma", 5, 0);

    expect(saved()).toEqual({
      "entry-a": { "video-hue": 10, "video-contrast": 30, "video-gamma": 5 },
      "entry-b": { "video-hue": 20 },
    });
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["another version", JSON.stringify({ v: 2, entries: { "entry-a": { "video-hue": 10 } } })],
    ["no entries", JSON.stringify({ v: 1 })],
    ["malformed entry values", JSON.stringify({ v: 1, entries: { "entry-a": "oops" } })],
  ])("treats %s as empty and recovers on the next save", (_name, raw) => {
    storage.setItem(KEY, raw);
    const store = new EntrySettingsStore("account-1");

    expect(store.open("entry-a")).toEqual({});
    store.set("entry-a", "video-hue", 20, 0);
    expect(saved()).toEqual({ "entry-a": { "video-hue": 20 } });
  });

  it("does not throw when storage is blocked", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("localStorage", undefined);
    const store = new EntrySettingsStore("account-1");

    expect(store.open("entry-a")).toEqual({});
    expect(() => store.set("entry-a", "video-hue", 10, 0)).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
  });

  it("does not throw when the quota is full, and keeps what was saved", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new EntrySettingsStore("account-1");
    store.set("entry-a", "video-hue", 10, 0);
    storage.setItem.mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    expect(() => store.set("entry-a", "video-hue", 20, 0)).not.toThrow();
    expect(store.open("entry-a")).toEqual({ "video-hue": 10 });
    expect(warn).toHaveBeenCalled();
  });
});

// Entries are stored from least to most recently used. This relies on object keys
// keeping their insertion order, which holds for UUIDs but not integer-like keys.
import type { AccountSettingValue } from "@/data/model/setting/account_setting/types";

export const MAX_ENTRIES = 500;

const VERSION = 1;

type EntryValues = Record<string, AccountSettingValue>;
type Entries = Record<string, EntryValues>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class EntrySettingsStore {
  readonly #storageKey: string;

  constructor(accountId: string) {
    this.#storageKey = `idah:entry-settings:${accountId}`;
  }

  open(entryId: string): EntryValues {
    const { [entryId]: values, ...others } = this.#read();
    if (!isPlainObject(values)) return {};

    this.#write({ ...others, [entryId]: values });
    return values;
  }

  set(entryId: string, key: string, value: AccountSettingValue, defaultValue: AccountSettingValue): void {
    // Re-read storage so changes made in another tab are kept.
    const { [entryId]: saved, ...others } = this.#read();
    const values: EntryValues = isPlainObject(saved) ? { ...saved } : {};

    if (value === defaultValue) {
      if (!(key in values)) return;
      delete values[key];
    } else {
      values[key] = value;
    }

    this.#write(Object.keys(values).length > 0 ? { ...others, [entryId]: values } : others);
  }

  #read(): Entries {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(this.#storageKey) ?? "null");
      if (!isPlainObject(data) || data.v !== VERSION || !isPlainObject(data.entries)) return {};
      return data.entries as Entries;
    } catch {
      return {};
    }
  }

  #write(entries: Entries): void {
    try {
      const recent = Object.fromEntries(Object.entries(entries).slice(-MAX_ENTRIES));
      localStorage.setItem(this.#storageKey, JSON.stringify({ v: VERSION, entries: recent }));
    } catch (error) {
      console.warn("Could not save entry settings in this browser", error);
    }
  }
}

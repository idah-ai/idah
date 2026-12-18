// -----------------------------------------------------------------------
// AccountSettingsManager — loads & persists the current user's account
// settings. It is a generic in-memory store (themes / prefs could live here
// later); today it backs command-palette shortcut overrides.
//
// The shortcut overrides are exposed as a Svelte `$state` object whose
// reference stays stable: it is only ever mutated in place (never reassigned),
// so CommandManagerV2 can hold the same object and read live values, while
// components reading it re-render automatically.
// -----------------------------------------------------------------------
import { SvelteMap } from "svelte/reactivity";
import { accountSettingBackendDataSource, commandShortcutKey } from "@/data/model/setting/account_setting/record";
import type { AccountSettingValue } from "@/data/model/setting/account_setting/types";

export class AccountSettingsManager {
  // All loaded settings, keyed by (plugin, key) → { id, value }. A composite key
  // is required because the same key can appear under several plugins.
  private settings = new SvelteMap<string, { id: string; value: AccountSettingValue }>();
  private entrySettings = new SvelteMap<string, AccountSettingValue>();
  private sharedSettings = new SvelteMap<string, AccountSettingValue>();
  private pendingWrites = new SvelteMap<string, Promise<void>>();

  // Live command-name → shortcut map. SAME reactive object handed to
  // CommandManagerV2. Mutated in place so the reference never changes.
  private overrides = $state<Record<string, string>>({});

  constructor(
    private readonly plugin: string,
    private readonly entryId?: string,
  ) {}

  getShortcutOverrides(): Record<string, string> {
    return this.overrides;
  }

  // Composite map key bound to this manager's active plugin namespace.
  #mapKey(key: string): string {
    return `${this.plugin} ${key}`;
  }

  get<T extends AccountSettingValue>(key: string): T | undefined {
    return this.settings.get(this.#mapKey(key))?.value as T | undefined;
  }

  // Create-or-update a setting in this manager's plugin namespace.
  async upsert(key: string, value: AccountSettingValue): Promise<void> {
    const { data } = await accountSettingBackendDataSource.upsert(key, value, this.plugin);
    this.settings.set(this.#mapKey(key), { id: data.id, value: data.value });
  }

  getForEntry<T extends AccountSettingValue>(key: string): T | undefined {
    return this.entrySettings.get(key) as T | undefined;
  }

  getShared<T extends AccountSettingValue>(key: string): T | undefined {
    return this.sharedSettings.get(key) as T | undefined;
  }

  async upsertForEntry(key: string, value: AccountSettingValue): Promise<void> {
    if (!this.entryId) throw new Error("Entry settings require an active entry");
    const entryId = this.entryId;
    await this.#orderedWrite(`entry:${key}`, async () => {
      const { data } = await accountSettingBackendDataSource.upsert(key, value, this.plugin, {
        entryId,
        keepalive: true,
      });
      this.entrySettings.set(key, data.value);
    });
  }

  async upsertShared(key: string, value: AccountSettingValue): Promise<void> {
    await this.#orderedWrite(`shared:${key}`, async () => {
      const { data } = await accountSettingBackendDataSource.upsert(key, value, "", { keepalive: true });
      this.sharedSettings.set(key, data.value);
    });
  }

  // Preserve commit order when repeated changes to one slider overlap.
  async #orderedWrite(key: string, write: () => Promise<void>): Promise<void> {
    const previous = this.pendingWrites.get(key);
    const pending = previous ? previous.catch(() => {}).then(write) : write();
    this.pendingWrites.set(key, pending);
    try {
      await pending;
    } finally {
      if (this.pendingWrites.get(key) === pending) this.pendingWrites.delete(key);
    }
  }

  async load(accountId: string): Promise<void> {
    if (!accountId) return;

    const [account, entry] = await Promise.allSettled([
      accountSettingBackendDataSource.list({ filters: { account_id: accountId }, noCache: true }),
      this.entryId
        ? accountSettingBackendDataSource.list({
            filters: { account_id: accountId, entry_id: this.entryId },
            noCache: true,
          })
        : undefined,
    ]);

    this.settings.clear();
    this.sharedSettings.clear();
    this.entrySettings.clear();
    if (account.status === "fulfilled") {
      for (const rec of account.value.data) {
        if (rec.plugin === "") this.sharedSettings.set(rec.key, rec.value);
        if (rec.plugin === this.plugin) this.settings.set(this.#mapKey(rec.key), { id: rec.id, value: rec.value });
      }
    }
    if (entry.status === "fulfilled") {
      for (const rec of entry.value?.data ?? []) {
        if (rec.plugin === this.plugin) this.entrySettings.set(rec.key, rec.value);
      }
    }

    this.#syncOverridesFromStore();
    if (account.status === "rejected") throw account.reason;
    if (entry.status === "rejected") throw entry.reason;
  }

  async setShortcut(name: string, shortcut: string): Promise<void> {
    this.overrides[name] = shortcut;
    await this.#persist();
  }

  async resetShortcut(name: string): Promise<void> {
    delete this.overrides[name];
    await this.#persist();
  }

  async resetAll(): Promise<void> {
    this.#clearOverrides();
    await this.#persist();
  }

  // Clear every key in place so the `$state` reference is preserved.
  #clearOverrides(): void {
    for (const key of Object.keys(this.overrides)) delete this.overrides[key];
  }

  #syncOverridesFromStore(): void {
    this.#clearOverrides();

    const value = this.settings.get(this.#mapKey(commandShortcutKey))?.value;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      for (const [name, shortcut] of Object.entries(value)) {
        if (typeof shortcut !== "string") continue;
        this.overrides[name] = shortcut;
      }
    }
  }

  async #persist(): Promise<void> {
    // Reuse the generic upsert path. Creates the row on first write, updates it
    // after — no account-creation seed needed.
    await this.upsert(commandShortcutKey, { ...this.overrides });
  }
}

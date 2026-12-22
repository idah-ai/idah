// ---------------------------------------------------------------------------
// IdahDriverV2 — Core app adapter
// ---------------------------------------------------------------------------
import type {
  IAnnotationsDriverV2,
  ICommandDriverV2,
  IConfig,
  IConfigProperty,
  IDatasetInfo,
  IEntryWorkTime,
  IIdahDriverV2,
  ILabelConfigCheckUpdate,
  IMediaInfo,
  IToolbarDriverV2,
  IStatsDriverV2,
  ISettingsDriverV2,
  IModeEvent,
  INotesDriverV2,
  IProjectInfo,
  IShapeConfig,
  ISyncErrorEvent,
  ISyncEvent,
  IAccountSettingsDriverV2,
  Unsubscribe,
  IFeedbackConfig,
} from "../types";

import { AstProcessor } from "../utils/ast-evaluator";
import { conformToformat, requiredFullfilled } from "../utils/label-config-check";
import { labelConfigIssueLabel } from "../utils/label-config-issue-labels";
import { modKey } from "../utils/browser";
import { IdbBackedAnnotationsDriverAdapter, type ReloadReason } from "./adapter/idb-driver";
import { isVersionOutdated } from "./version-notice";
import { createReloadScheduler } from "./reload-scheduler";
import { dismissToast, showToast } from "@/components/ui/toast/index.svelte";
import registerCommands from "./command";
import { CommandManagerV2 } from "./manager/command-manager";
import { ToolbarManagerV2 } from "./manager/toolbar-manager.svelte";
import { AccountSettingsManager } from "./manager/account-settings-manager.svelte";

import type { RecordResponse } from "@/data/model/types";

// ── Constants ────────────────────────────────────────────────────────────

const PLUGIN_ID = "idah-video"; // TODO: make this dynamic from the route param

/** Fixed id for the "close other tabs" toast so it can be dismissed on unblock. */
const BLOCKED_TOAST_ID = "idb-blocked";

/** Fixed id for the "label configuration updated" toast so repeats replace it. */
const LABEL_CONFIG_TOAST_ID = "label-config-updated";

/**
 * Return a config whose shape keys are ordered by their persisted `order` field.
 * The `labeling_configuration` comes from a jsonb column, which does not preserve
 * object key order, so we re-establish the Label Editor order here — once, at the
 * driver source — so every consumer (`Object.entries(config)` in the plugins,
 * selectors, etc.) sees shapes in the intended order.  Legacy shapes without an
 * `order` fall back to the end. JS preserves string-key insertion order, so
 * rebuilding the object is enough.
 */
function sortConfigByOrder(config: IConfig): IConfig {
  return Object.fromEntries(
    Object.entries(config).sort(([, a], [, b]) => (a.order ?? Infinity) - (b.order ?? Infinity)),
  );
}

// ---------------------------------------------------------------------------
// Main IdahDriverV2 — Core App Adapter
// ---------------------------------------------------------------------------
export class IdahDriverV2 implements IIdahDriverV2 {
  private readonly commandMgr = new CommandManagerV2();
  private readonly toolbarMgr = new ToolbarManagerV2();
  private readonly accountSettingsMgr: AccountSettingsManager;
  private readonly rpc = new JsonRpcDatasource(`/api/v1/dataset/annotations/_rpc`);

  private pendingCount = 0;
  #readOnly = false;
  #scheduleReload: () => void;

  // The dataset's label-config version as loaded by this tool, and whether the
  // reload notice has already been shown. Write responses carrying a different
  // version trigger the notice once.
  #labelConfigVersionId: string | null;
  #labelConfigNoticeShown = false;

  // ── Adapters exposed to the user ──────────────────────────────────────

  readonly command: ICommandDriverV2;
  readonly toolbar: IToolbarDriverV2;
  readonly annotations: IAnnotationsDriverV2;
  readonly notes: INotesDriverV2;
  readonly stats: IStatsDriverV2;
  readonly settings: ISettingsDriverV2;

  // ── Activity context ──────────────────────────────────────────────────

  private _id: string;
  private _entryName: string;
  private _dataset: IDatasetInfo;
  private _project: IProjectInfo;
  private _media: IMediaInfo;
  private _config: IConfig;
  private _feedbackConfig: IFeedbackConfig;
  private _workflowStep: string;
  private _entryStatus: string;
  private _timeTracking: Record<string, number> | null;
  private _workTimes: IEntryWorkTime[];
  private _mode = "editor";
  private _ready = false;

  // ── Callback stores ───────────────────────────────────────────────────

  private readyCallbacks: Set<() => void> = new Set();
  private modeChangeListeners: Set<(event: IModeEvent) => void> = new Set();
  private syncChangeListeners: Set<(event: ISyncEvent) => void> = new Set();
  private syncErrorListeners: Set<(event: ISyncErrorEvent) => void> = new Set();
  private labelConfigCheckListeners: Set<(update: ILabelConfigCheckUpdate) => void> = new Set();

  // ── Internal references (have cache/clearCache) ──────────────────────
  private idbAnnotationsDriver: (IAnnotationsDriverV2 & { clearCache(): Promise<void> }) | null = null;
  #notesAdapter: NotesDriverAdapter | null = null;
  #settingsAdapter: SettingsDriverAdapter | null = null;

  constructor(opts: {
    id: string;
    entryName: string;
    dataset: IDatasetInfo;
    project: IProjectInfo;
    media: IMediaInfo;
    config: IConfig;
    feedbackConfig: IFeedbackConfig;
    workflowStep: string;
    entryStatus: string;
    timeTracking: Record<string, number> | null;
    workTimes: IEntryWorkTime[];
  }) {
    this._id = opts.id;
    this._entryName = opts.entryName;
    this._dataset = opts.dataset;
    this._project = opts.project;
    this._media = opts.media;
    this._config = sortConfigByOrder(opts.config);
    this._feedbackConfig = opts.feedbackConfig;
    this._workflowStep = opts.workflowStep;
    this._entryStatus = opts.entryStatus;
    this._timeTracking = opts.timeTracking;
    this._workTimes = opts.workTimes;
    this.#labelConfigVersionId = opts.dataset.label_config_version_id ?? null;
    this.accountSettingsMgr = new AccountSettingsManager(this._dataset.modality);
    this.rpc.setErrorObserver((err) => {
      this.syncErrorListeners.forEach((cb) => cb(err));
    });

    this.#scheduleReload = createReloadScheduler({
      pendingCount: () => this.pendingCount,
      onSyncChange: (cb) => this.onSyncChange((event) => cb(event.queued)),
      reload: () => this.#reload(),
      onSchedule: () => {
        // Block local writes so the queue can drain and the closed DB is not
        // written to; the reload happens once the queue empties.
        this.#readOnly = true;
      },
    });

    // Build command & toolbar adapters
    this.command = new CommandDriverAdapter(this.commandMgr);
    this.toolbar = new ToolbarDriverAdapter(this.toolbarMgr);

    // Hand the live override map to the dispatcher. AccountSettingsManager
    // populates it in place on load(), so the dispatcher sees overrides without
    // any re-wiring.
    this.commandMgr.attachOverrides(this.accountSettingsMgr.getShortcutOverrides());

    const backendDriver = createBackendCrudDriver(this._id, this.rpc);
    const idbDriver = IdbBackedAnnotationsDriverAdapter({
      entryId: this._id,
      pluginId: PLUGIN_ID,
      backend: backendDriver,
      enqueue: (op: Promise<unknown>) => this.#enqueue(op),
      isReadOnly: () => this.#readOnly,
      onReloadRequired: (reason) => this.#handleReloadRequired(reason),
      onUnblocked: () => this.#dismissBlockedToast(),
      onWriteResponse: (response) => this.#handleWriteResponse(response),
      onLabelConfigCheckUpdated: (update) => this.#emitLabelConfigCheckUpdated(update),
    });
    this.idbAnnotationsDriver = idbDriver;
    this.annotations =
      idbDriver?.sealed() ??
      new AnnotationsDriverAdapter(
        this._id,
        this.rpc,
        undefined,
        (response) => this.#handleWriteResponse(response),
        (update) => this.#emitLabelConfigCheckUpdated(update),
      );

    // Build notes driver with observer-based push interface
    const notesAdapter = new NotesDriverAdapter(this._id);
    this.notes = notesAdapter.sealed();
    this.#notesAdapter = notesAdapter;

    // Build stats driver — core stats from this driver + plugin-registered providers
    this.stats = new StatsDriverAdapter(this);

    // Build settings driver — plugin-registered settings shown in the topbar menu.
    // Plugins get the sealed (register/invalidate) view; core keeps the full
    // adapter (collect/revision) via `settingsAdapter`, same split as notes.
    const settingsAdapter = new SettingsDriverAdapter();
    this.settings = settingsAdapter.sealed();
    this.#settingsAdapter = settingsAdapter;

    // ── Register default commands ─────────────────────────────────────
    registerCommands(this);

    this.onSyncChange((syncChangeEvent) => {
      this._ready = syncChangeEvent.queued == 0;
      if (this._ready) for (const cb of this.readyCallbacks) cb();
    });

    this.onSyncError((syncErrorEvent) => {
      console.error({ syncErrorEvent });
    });

    this.onReady(() => {
      console.log("SYNC READY");
    });

    queueMicrotask(() => {
      this._ready = true;
      for (const cb of this.readyCallbacks) cb();
    });
  }

  // ── Internal — used by core commands only ──────────────────────────────

  /**
   * @internal Used by core-internal components like NoteOverlay.
   * Returns the concrete NotesDriverAdapter (not the INotesDriverV2 interface)
   * for access to core-internal methods (onNotePosition, onNoteSelection, etc.).
   */
  get notesAdapter(): NotesDriverAdapter | null {
    return this.#notesAdapter;
  }

  /**
   * @internal Used by the core topbar settings menu only.
   * Returns the concrete SettingsDriverAdapter (not the sealed
   * ISettingsDriverV2) for access to core-only methods (collect, revision).
   */
  get settingsAdapter(): SettingsDriverAdapter | null {
    return this.#settingsAdapter;
  }

  /**
   * @internal Used by core.reset command only.
   * Clears the IDB cache. Not on IIdahDriverV2; not reachable from the
   * sealed object returned by createIdahDriverV2.
   */
  async resetCache(): Promise<void> {
    await (this.idbAnnotationsDriver?.clearCache() ?? Promise.resolve());
  }

  /**
   * @internal Used by core.retry command only.
   * Resumes the RPC queue after a sync error.
   */
  resumeSync(): void {
    this.rpc.resume();
  }

  #enqueue(op: Promise<unknown>): void {
    this.pendingCount++;
    this.#emitSyncChange();
    op.catch(console.error).finally(() => {
      this.pendingCount--;
      this.#emitSyncChange();
    });
  }

  /**
   * Another tab upgraded (or blocked) the local cache database. The driver has
   * already closed it.
   *
   * - `"upgraded"`: reload once queued backend writes drain, so none are lost.
   * - `"blocked"`: an older tab holds the DB open; reloading would just block
   *   again, so only warn the user to close the other tabs.
   */
  #handleReloadRequired(reason: ReloadReason): void {
    if (reason === "blocked") {
      showToast.warning({
        id: BLOCKED_TOAST_ID,
        title: "Close other tabs of this editor",
        description: "Close other tabs of this editor to continue.",
        dismissable: true,
        duration: Infinity,
      });
      return;
    }

    showToast.info({
      title: "Reload to continue",
      description: "This editor was updated in another tab. Reload to continue.",
      dismissable: true,
      duration: Infinity,
    });

    this.#scheduleReload();
  }

  #dismissBlockedToast(): void {
    dismissToast(BLOCKED_TOAST_ID);
  }

  /**
   * A write response carried the dataset's current label-config version. When it
   * differs from the version this tool loaded, the config changed under us:
   * show a reload notice (once). The tool handles versions no further than that.
   */
  #handleWriteResponse(response: unknown): void {
    if (this.#labelConfigNoticeShown) return;
    if (!isVersionOutdated(this.#labelConfigVersionId, response)) return;
    this.#labelConfigNoticeShown = true;
    showToast.info({
      id: LABEL_CONFIG_TOAST_ID,
      title: "Label configuration updated",
      description: "Reload to see the new label configuration.",
      dismissable: true,
      duration: Infinity,
    });
  }

  #reload(): void {
    if (typeof location !== "undefined") location.reload();
  }

  #emitSyncChange(): void {
    const event: ISyncEvent = { queued: this.pendingCount };
    this.syncChangeListeners.forEach((cb) => cb(event));
  }

  // ── Readonly properties ───────────────────────────────────────────────

  get id(): string {
    return this._id;
  }

  get entryName(): string {
    return this._entryName;
  }

  get dataset(): IDatasetInfo {
    return { ...this._dataset };
  }

  get project(): IProjectInfo {
    return { ...this._project };
  }

  get media(): IMediaInfo {
    return { ...this._media };
  }
  get workflowStep(): string {
    return this._workflowStep;
  }
  get entryStatus(): string {
    return this._entryStatus;
  }

  get timeTracking(): Record<string, number> | null {
    return this._timeTracking;
  }

  get workTimes(): IEntryWorkTime[] {
    return this._workTimes;
  }

  get mode(): string {
    return this._mode;
  }
  get config(): IConfig {
    return this._config;
  }
  get feedbackConfig(): IFeedbackConfig {
    return this._feedbackConfig;
  }

  get accountSettings(): IAccountSettingsDriverV2 {
    return this.accountSettingsMgr;
  }

  getFilteredConfig(
    shapeType: string,
    value: Record<string, unknown>,
    objectName: string = "",
  ): IShapeConfig | undefined {
    const raw = this._config[shapeType];
    if (!raw) return undefined;
    const ast = new AstProcessor(new Map(this.#objectVariables(value, objectName)));
    return {
      values: raw.values,
      properties: raw.properties.filter((p) => {
        if (typeof p.visibility === "boolean") return p.visibility;
        return ast.processAST(p.visibility);
      }),
    };
  }

  // ── Label configuration check (host shared module) ────────────────────

  requiredFullfilled(value: Record<string, unknown> | undefined, properties: IConfigProperty[] = []): boolean {
    return requiredFullfilled(value, properties);
  }

  conformToformat(value: string | number | string[] | boolean | undefined, property: IConfigProperty): boolean {
    return conformToformat(value, property);
  }

  labelConfigIssueLabel(code: string): string {
    return labelConfigIssueLabel(code);
  }

  // ── Mode management ───────────────────────────────────────────────────

  setMode(mode: string): void {
    const oldValue = this._mode;
    if (oldValue === mode) return;
    this._mode = mode;
    this.commandMgr.currentMode = mode;
    const event: IModeEvent = { oldValue, newValue: mode };
    for (const cb of this.modeChangeListeners) cb(event);
  }

  onModeChange(cb: (event: IModeEvent) => void): Unsubscribe {
    this.modeChangeListeners.add(cb);
    return () => this.modeChangeListeners.delete(cb);
  }

  // ── Lifecycle callbacks ───────────────────────────────────────────────

  onReady(cb: () => void): void {
    if (this._ready) cb();
    this.readyCallbacks.add(cb);
  }

  onSyncChange(cb: (event: ISyncEvent) => void): Unsubscribe {
    this.syncChangeListeners.add(cb);
    return () => this.syncChangeListeners.delete(cb);
  }

  onSyncError(cb: (event: ISyncErrorEvent) => void): Unsubscribe {
    this.syncErrorListeners.add(cb);
    return () => this.syncErrorListeners.delete(cb);
  }

  onLabelConfigCheckUpdated(cb: (update: ILabelConfigCheckUpdate) => void): Unsubscribe {
    this.labelConfigCheckListeners.add(cb);
    return () => this.labelConfigCheckListeners.delete(cb);
  }

  #emitLabelConfigCheckUpdated(update: ILabelConfigCheckUpdate): void {
    for (const cb of this.labelConfigCheckListeners) cb(update);
  }

  // ── Keyboard dispatch ──────────────────────────────────────────────────

  handleKeydown(event: KeyboardEvent): boolean {
    if (modKey(event) && event.code === "Space") {
      (this.command as CommandDriverAdapter).openPalette();
      return true;
    }

    return this.command.resolveKeyEvent(event, this._mode);
  }

  /**
   * Fire-and-forget activity ping for time tracking.
   * Sends at most one request per 2-minute slot (throttled client-side).
   * The server floors the time to the even minute; an empty ping is enough.
   */
  #lastNotifySlot = 0;
  notifyActivity(): void {
    const SLOT = 120; // 2 minutes in seconds
    const now = Date.now();
    const currentSlot = Math.floor(now / (SLOT * 1000));
    if (currentSlot === this.#lastNotifySlot) return;
    this.#lastNotifySlot = currentSlot;

    entriesBackendDataSource.activity(this._id).catch(() => {
      // Swallow — fire-and-forget; server-side mutation hooks cover real work.
    });
  }

  // ── Private helpers ───────────────────────────────────────────────────

  #objectVariables(
    obj: Record<string, unknown>,
    root?: string,
  ): [string, string | number | string[] | boolean | undefined][] {
    return Object.entries(obj).reduce<[string, string | number | string[] | boolean | undefined][]>((acc, [k, v]) => {
      if (typeof v === "object" && !Array.isArray(v) && v !== null) {
        acc.push(...this.#objectVariables(v as Record<string, unknown>, root ? `${root}.${k}` : k));
      } else {
        acc.push([root ? `${root}.${k}` : k, v as string | number | string[] | boolean | undefined]);
      }
      return acc;
    }, []);
  }

  sealed(): IIdahDriverV2 {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const driver = this;
    return {
      get id() {
        return driver.id;
      },
      get entryName() {
        return driver.entryName;
      },
      get dataset() {
        return driver.dataset;
      },
      get project() {
        return driver.project;
      },
      get media() {
        return driver.media;
      },
      get workflowStep() {
        return driver.workflowStep;
      },
      get entryStatus() {
        return driver.entryStatus;
      },
      get timeTracking() {
        return driver.timeTracking;
      },
      get workTimes() {
        return driver.workTimes;
      },
      get mode() {
        return driver.mode;
      },
      get config() {
        return driver.config;
      },
      get command() {
        return driver.command;
      },
      get toolbar() {
        return driver.toolbar;
      },
      get annotations() {
        return driver.annotations;
      },
      get notes() {
        return driver.notes;
      },
      get accountSettings() {
        return driver.accountSettings;
      },
      get stats() {
        return driver.stats;
      },
      get settings() {
        return driver.settings;
      },

      setMode: driver.setMode.bind(driver),
      onModeChange: driver.onModeChange.bind(driver),
      onReady: driver.onReady.bind(driver),
      onSyncChange: driver.onSyncChange.bind(driver),
      onSyncError: driver.onSyncError.bind(driver),
      getFilteredConfig: driver.getFilteredConfig.bind(driver),
      requiredFullfilled: driver.requiredFullfilled.bind(driver),
      conformToformat: driver.conformToformat.bind(driver),
      labelConfigIssueLabel: driver.labelConfigIssueLabel.bind(driver),
      onLabelConfigCheckUpdated: driver.onLabelConfigCheckUpdated.bind(driver),
      handleKeydown: driver.handleKeydown.bind(driver),
      notifyActivity: driver.notifyActivity.bind(driver),
    };
  }
}

// ── Factory ──────────────────────────────────────────────────────────────

import { JsonRpcDatasource } from "@/data/jsonrpc";
import { entriesBackendDataSource } from "@/data/model/dataset/entries/record";
import { mediaBackendDataSource, MediaRecord } from "@/data/model/media/medias/medias-record";
import { AnnotationsDriverAdapter, createBackendCrudDriver } from "./adapter/annotationsBackendCrud";
import { CommandDriverAdapter } from "./adapter/command";
import { NotesDriverAdapter } from "./adapter/notes";
import { ToolbarDriverAdapter } from "./adapter/toolbar";
import { StatsDriverAdapter } from "./adapter/stats";
import { SettingsDriverAdapter } from "./adapter/settings.svelte";

export async function createIdahDriverV2(entryId: string): Promise<IdahDriverV2> {
  const latestEntryRes = await entriesBackendDataSource.get(entryId, {
    included: ["dataset", "dataset.project", "entry_work_times"],
    noCache: true,
  });

  const entry = latestEntryRes.data;
  const dataset = entry.dataset;

  const datasetInfo: IDatasetInfo = {
    id: dataset.id,
    name: dataset.name,
    modality: dataset.modality,
    label_config_version_id: dataset.label_config_version_id ?? null,
  };

  const projectInfo: IProjectInfo = {
    id: dataset.project.id,
    name: dataset.project.name,
  };

  // Get media info
  const mediaRes = (await mediaBackendDataSource.getInfo({
    resource: entry.resource,
  })) as RecordResponse<MediaRecord>;

  const m = mediaRes.data;
  const mediaInfo = {
    id: entry.id,
    resource: m.resource,
    key: m.key,
    mime_type: m.mime_type,
    filename: m.filename,
    meta: m.meta,
    url:
      // TODO: this is a hack to get the correct media URL for video vs image.
      // We should have a better way to determine the media type and URL.
      entry.dataset.modality === "idah-video"
        ? `/api/v1/media/medias/files/${entry.resource}/master.m3u8`
        : `/api/v1/media/medias/files/${entry.resource}/processed.webp`,
  };

  const driver = new IdahDriverV2({
    id: entry.id,
    entryName: entry.name || mediaInfo.filename, // `entries.name` is optional (API, imports)
    dataset: datasetInfo,
    project: projectInfo,
    media: mediaInfo,
    config: dataset.labeling_configuration as IConfig,
    feedbackConfig: dataset.feedback_configuration as IFeedbackConfig,
    workflowStep: entry.wf_step,
    entryStatus: entry.status,
    timeTracking: entry.time_tracking ?? null,
    workTimes: (entry.entry_work_times ?? []).map((wt) => ({
      accountId: wt.account_id,
      email: wt.email,
      wfStep: wt.wf_step,
      seconds: wt.seconds,
      sessionStartedAt: wt.session_started_at,
    })),
  });

  return driver;
}

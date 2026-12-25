// ---------------------------------------------------------------------------
// data.svelte.ts — Generic range‑based in‑memory data store
//
// Holds a collection of items (annotations, notes, …) and a `loadedRange`
// that tracks which frame region is currently buffered.
//
// `preloadRange(newStart, newEnd)` fetches only the segments not already
// in memory, merges new items, and optionally cleans up old ones when the
// collection grows beyond a threshold.
// ---------------------------------------------------------------------------
import { selection } from "$lib/state/selection.svelte";
import { uuidv7 } from "uuidv7";
import { markOccupancyDirty } from "$lib/mask/occupancy";

/** Minimum interface an item must expose. */
export interface DataItem {
  id: string;
}

/** Signature of the external fetch function. */
export type RangeFetchFn<T extends DataItem> = (rangeStart: number, rangeEnd: number) => Promise<T[]>;

/**
 * How to extract the frame range from an item.
 * Return `null` if the item doesn't carry frame info (it will be kept on cleanup).
 */
export type GetItemRange<T> = (item: T) => [number, number] | null;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Given the current loaded range and a requested range,
 * return the sub‑ranges of `requested` that are NOT already covered.
 *
 * Returns an array of `[start, end]` segments (inclusive on both sides).
 */
export function computeMissingRanges(loaded: [number, number] | null, request: [number, number]): [number, number][] {
  const [rStart, rEnd] = request;
  if (rStart > rEnd) return [];

  if (loaded === null) {
    return [[rStart, rEnd]];
  }

  const [lStart, lEnd] = loaded;

  // No overlap at all
  if (rEnd < lStart) {
    return [[rStart, rEnd]];
  }
  if (rStart > lEnd) {
    return [[rStart, rEnd]];
  }

  // At least partial overlap
  const missing: [number, number][] = [];

  if (rStart < lStart) {
    missing.push([rStart, lStart - 1]);
  }
  if (rEnd > lEnd) {
    missing.push([lEnd + 1, rEnd]);
  }

  return missing;
}

// ---------------------------------------------------------------------------
// DataStore factory
// ---------------------------------------------------------------------------

export interface AnnotationDataStore extends DataStore<AnnotationItem> {
  restore(record: AnnotationItem): Promise<AnnotationItem>;
  setShape(annotationId: string, key: string, value: object | null): Promise<void>;
  setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<void>;
}

export interface DataStore<T extends DataItem> {
  readonly items: T[];
  readonly loadedRange: [number, number] | null;
  readonly pending: boolean;

  preloadRange(newStart: number, newEnd: number): Promise<void>;
  remove(id: string): void;
  upsert(item: T): void;
  reset(items: T[], range: [number, number]): void;
  clear(): void;

  /**
   * Create a new item: generate an id (or use the one provided), insert locally, then persist.
   */
  create(data: Partial<T> & { id?: string }): Promise<T>;

  /**
   * Delete an item by id on the driver, then remove it from the local store.
   */
  delete(id: string): Promise<void>;

  /**
   * Update an item on the driver, then replace it in the local store.
   */
  update(item: T): Promise<void>;

  /** Configurable threshold — when item count exceeds this, cleanup runs. */
  maxItems: number;

  /** Optional cleanup callback — receives proposed range + count, returns range to retain. */
  onCleanup: ((proposedLoadedRange: [number, number], currentCount: number) => [number, number]) | undefined;

  /** Override to tell the store how to extract frame range from items. */
  getItemRange: GetItemRange<T>;
}

// ─── Annotation store factory ──────────────────────────────────────────

export type AnnotationItem = {
  id: string;
  shape_type: string;
  shape_args: Record<string, unknown>;
  category: string;
  properties?: Record<string, unknown>;
  metadata?: {
    id: string;
    createdAt: Date;
    updatedAt: Date;
    metadata?: Record<string, unknown>;
    [key: string]: unknown;
  };
  synced?: boolean;
  [key: string]: unknown;
};

/**
 * Create a DataStore pre-configured for annotations.
 *
 * The `fetchFn` is bound to the driver so the store can query only the
 * missing frame ranges on demand.
 *
 * @param driver  An object with a `fetch(filter?)` method compatible with
 *                `IAnnotationsDriverV2`.
 * @returns       A DataStore wired up for annotations.
 */
export interface AnnotationDriver {
  fetch(filter?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  create(data: Record<string, unknown>): Promise<{ id: string } & Record<string, unknown>>;
  update(id: string, data: Record<string, unknown>): Promise<void>;
  delete(id: string): Promise<void>;
  restore(id: string): Promise<void>;
  setShape(annotationId: string, key: string, value: object | null): Promise<void>;
  setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<void>;
}

function syncSelectionOnUpdate(updatedId: string): void {
  if (selection.isAnnotationSelected(updatedId)) {
    const store = data.annotations;
    if (!store) return;
    const fresh = store.items.find((i) => i.id === updatedId);
    if (fresh){
      // Re-select the annotation to refresh the reference in the set
      // (the ID stays the same, but we need to ensure the derived
      //  selectedAnnotations getter picks up the fresh object)
      selection.deselectAnnotation(updatedId);
      selection.addAnnotations([updatedId]);
    }
  }
}

function syncSelectionOnDelete(deletedId: string): void {
  if (selection.isAnnotationSelected(deletedId)) {
    selection.deselectAnnotation(deletedId);
  }
}

// Ids of annotations this tab created or updated since the last sync settle.
// Their check result arrives in the write response and is written into the
// host's cache; when the queue drains we read the four `label_config_*` fields
// back and upsert them into this store, so the error icon and the entry
// statistics update without a reopen. Only those fields are taken — never the
// user's own fields.
const pendingCheckIds = new Set<string>();

export function createAnnotationStore(driver: AnnotationDriver): AnnotationDataStore {
  const store = createDataStore<AnnotationItem>(async () => {
    const items = await driver.fetch();
    return items as AnnotationItem[];
  });

  store.getItemRange = () => null;

  const originalUpsert = store.upsert.bind(store);

  return {
    // ── Delegate getters/setters directly (NOT via spread, which would
    //     evaluate $state getters once and lose reactivity) ──────────
    get items() {
      return store.items;
    },
    get loadedRange() {
      return store.loadedRange;
    },
    get pending() {
      return store.pending;
    },
    get maxItems() {
      return store.maxItems;
    },
    set maxItems(v) {
      store.maxItems = v;
    },
    get onCleanup() {
      return store.onCleanup;
    },
    set onCleanup(v) {
      store.onCleanup = v;
    },
    get getItemRange() {
      return store.getItemRange;
    },
    set getItemRange(v) {
      store.getItemRange = v;
    },
    preloadRange: (s: number, e: number) => store.preloadRange(s, e),
    remove: (id: string) => store.remove(id),
    upsert: (item: AnnotationItem) => {
      originalUpsert(item);
    },
    reset: (items: AnnotationItem[], range: [number, number]) => store.reset(items, range),
    clear: () => store.clear(),

    async create(data: Partial<AnnotationItem> & { id?: string }): Promise<AnnotationItem> {
      const id = data.id ?? uuidv7();
      const item = { ...data, id } as AnnotationItem;
      // Optimistic: insert locally first
      originalUpsert(item);
      try {
        // Strip null metadata — backend only accepts a Hash or omitted field
        const payload = $state.snapshot({ ...data, id });
        if (payload.metadata == null) {
          delete payload.metadata;
        }
        await driver.create(payload);
      } catch {
        // Rollback on failure
        store.remove(id);
        throw new Error("Failed to create annotation");
      }
      // The create response carries this annotation's check result; read it back
      // once the queue settles (see refreshLabelConfigChecks).
      pendingCheckIds.add(id);
      return item;
    },

    async delete(id: string): Promise<void> {
      const item = store.items.find((i) => i.id === id);
      // Optimistic: remove locally first + deselect if it was selected. Record
      // the tombstone so note markers and the History panel keep showing it.
      syncSelectionOnDelete(id);
      store.remove(id);
      if (item) setDeletedAnnotation(item);
      await driver.delete(id);
      markOccupancyDirty();
    },

    async restore(record: AnnotationItem): Promise<AnnotationItem> {
      // Local-first: forget the tombstone and insert the snapshot immediately so
      // the annotation reappears (the pre-delete snapshot carries everything
      // needed to redisplay it, including mask tile data merged into
      // shape_args). The backend restore is enqueued like every other write;
      // see the IAnnotationsDriverV2.restore contract.
      removeDeletedAnnotation(record.id);
      originalUpsert(record);
      markOccupancyDirty();
      await driver.restore(record.id);
      return record;
    },

    async update(item: AnnotationItem): Promise<void> {
      const old = store.items.find((i) => i.id === item.id);
      // Optimistic: update locally first + refresh selection reference
      // Preserve any mask tile keys (tile-*) already present in the local
      // record's shape_args. The update command strips these before sending to
      // the backend (they live in annotation_shape), but the local merged view
      // must keep them or the mask disappears until the next reload.
      const merged: AnnotationItem = { ...item };
      if (old && old.shape_args && merged.shape_args) {
        const oldShape = old.shape_args as Record<string, unknown>;
        const newShape = merged.shape_args as Record<string, unknown>;
        for (const key of Object.keys(oldShape)) {
          if (key.startsWith("tile-") && !(key in newShape)) {
            newShape[key] = oldShape[key];
          }
        }
      }
      originalUpsert(merged);
      syncSelectionOnUpdate(item.id);
      try {
        await driver.update(item.id, $state.snapshot(merged));
      } catch {
        // Rollback
        if (old) originalUpsert(old);
        throw new Error("Failed to update annotation");
      }
      // The update response carries this annotation's check result; read it back
      // once the queue settles (see refreshLabelConfigChecks).
      pendingCheckIds.add(item.id);
    },

    async setShape(annotationId: string, key: string, value: object | null): Promise<void> {
      // Optimistic local update: merge tile data into the annotation's shape_args
      const record = store.items.find((i) => i.id === annotationId);
      const originalShape = record ? { ...(record.shape_args as Record<string, unknown>) } : null;
      if (record) {
        const shape = { ...(record.shape_args as Record<string, unknown>) };
        if (value === null) {
          delete shape[key];
        } else {
          shape[key] = value;
        }
        // Use store.upsert to update the local record, then force reactivity
        // by replacing the entire items array (store.upsert mutates in-place
        // which Svelte 5 $state doesn't track).
        originalUpsert({ ...record, shape_args: shape as any });
        // Force a new array reference for Svelte 5 reactivity
        const all = [...store.items];
        store.reset(all, store.loadedRange ?? [0, 0]);
      }

      try {
        await driver.setShape(annotationId, key, $state.snapshot(value));
        markOccupancyDirty();
      } catch (e) {
        // Rollback optimistic update on failure
        if (record && originalShape) {
          originalUpsert({ ...record, shape_args: originalShape as any });
          const all = [...store.items];
          store.reset(all, store.loadedRange ?? [0, 0]);
        }
        console.error("Failed to save shape tile", { annotationId, key, error: e });
        throw e; // Re-throw so the caller (flush-tiles / sync-error observer) can surface it
      }
    },

    async setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<void> {
      if (entries.length === 0) return;

      // Optimistic local update: apply all tile mutations in a single pass
      const record = store.items.find((i) => i.id === annotationId);
      const originalShape = record ? { ...(record.shape_args as Record<string, unknown>) } : null;
      if (record) {
        const shape = { ...(record.shape_args as Record<string, unknown>) };
        for (const { key, value } of entries) {
          if (value === null) {
            delete shape[key];
          } else {
            shape[key] = value;
          }
        }
        originalUpsert({ ...record, shape_args: shape as any });
        // Single store reset for the entire batch, not one per tile
        const all = [...store.items];
        store.reset(all, store.loadedRange ?? [0, 0]);
      }

      try {
        await driver.setShapes(annotationId, entries.map((e) => ({ key: e.key, value: $state.snapshot(e.value) })));
        markOccupancyDirty();
      } catch (e) {
        // Rollback all tile mutations on failure
        if (record && originalShape) {
          originalUpsert({ ...record, shape_args: originalShape as any });
          const all = [...store.items];
          store.reset(all, store.loadedRange ?? [0, 0]);
        }
        console.error("Failed to save shape tiles in batch", { annotationId, entries, error: e });
        throw e;
      }
    },
  };
}

// ─── Note store (push-based) ─────────────────────────────────────────────

export type NoteItem = {
  id: string;
  [key: string]: unknown;
};

export interface PendingNoteEntry {
  type: "entry";
  /** Scene normalized position (0-1) */
  x: number;
  y: number;
}

export interface PendingNoteAnnotation {
  type: "annotation";
  /** Annotation ID the note is anchored to */
  annotationId: string;
  /** Normalised offset from the annotation centroid (0-1) */
  x: number;
  y: number;
}

export type PendingNoteScene = PendingNoteEntry | PendingNoteAnnotation | null;

let _pendingNoteScene: PendingNoteScene = $state(null);

export function setPendingNoteScene(pos: PendingNoteScene): void {
  _pendingNoteScene = pos;
}

export const pendingNoteScene = {
  get value(): PendingNoteScene { return _pendingNoteScene; },
};

export function createDataStore<T extends DataItem>(fetchFn: RangeFetchFn<T>): DataStore<T> {
  // ── Internal state ──────────────────────────────────────────────────
  let items = $state<T[]>([]);
  let loadedRange: [number, number] | null = $state(null);
  let pending = $state(false);
  let maxItems = 1000;
  let onCleanup: DataStore<T>["onCleanup"] = undefined;
  let getItemRange: GetItemRange<T> = () => null;

  // ── Internal helpers ────────────────────────────────────────────────

  function extendLoadedRange(newStart: number, newEnd: number): void {
    if (loadedRange === null) {
      loadedRange = [newStart, newEnd];
    } else {
      loadedRange = [Math.min(loadedRange[0], newStart), Math.max(loadedRange[1], newEnd)];
    }
  }

  function maybeCleanup(currentStart: number, currentEnd: number): void {
    if (loadedRange === null) return;

    // Determine which range to retain
    let retainRange: [number, number];
    if (onCleanup) {
      retainRange = onCleanup(loadedRange, items.length);
    } else {
      // Default: extend the current viewport range by 50 % on each side
      const margin = (currentEnd - currentStart) * 0.5;
      retainRange = [Math.max(0, currentStart - margin), currentEnd + margin];
    }

    // Remove items whose range doesn't overlap with retainRange
    const old = items.splice(0, items.length); // drain first
    for (const item of old) {
      const range = getItemRange(item);
      if (range === null) {
        items.push(item); // keep items without frame info
      } else if (range[0] <= retainRange[1] && range[1] >= retainRange[0]) {
        items.push(item);
      }
    }

    loadedRange = retainRange;
  }

  // ── Public API ──────────────────────────────────────────────────────

  async function preloadRange(newStart: number, newEnd: number): Promise<void> {
    if (newStart > newEnd) return;

    pending = true;

    try {
      const missingRanges = computeMissingRanges(loadedRange, [newStart, newEnd]);

      if (missingRanges.length > 0) {
        // Fetch each missing range and collect new items
        const newItems: T[] = [];
        for (const [segStart, segEnd] of missingRanges) {
          const fetched = await fetchFn(segStart, segEnd);
          newItems.push(...fetched);
        }

        if (newItems.length > 0) {
          // Merge new items into the existing collection (dedup by id)
          const existingIds = new Set(items.map((i) => i.id));
          for (const item of newItems) {
            if (!existingIds.has(item.id)) {
              items.push(item);
              existingIds.add(item.id);
            }
          }
        }

        // Always extend loaded range so we don't re-fetch empty regions
        extendLoadedRange(newStart, newEnd);
      }

      // Always run cleanup check after a preload attempt
      if (items.length > maxItems) {
        maybeCleanup(newStart, newEnd);
      }
    } finally {
      pending = false;
    }
  }

  function remove(id: string): void {
    const idx = items.findIndex((i) => i.id === id);
    if (idx !== -1) {
      items.splice(idx, 1);
    }
  }

  function upsert(item: T): void {
    const idx = items.findIndex((i) => i.id === item.id);
    if (idx !== -1) {
      items[idx] = item;
    } else {
      items.push(item);
    }
  }

  function reset(initialItems: T[], range: [number, number]): void {
    items.length = 0;
    for (const item of initialItems) {
      items.push(item);
    }
    loadedRange = range;
  }

  function clear(): void {
    items.length = 0;
    loadedRange = null;
  }

  return {
    get items() {
      return items;
    },
    get loadedRange() {
      return loadedRange;
    },
    get pending() {
      return pending;
    },

    preloadRange,
    remove,
    upsert,
    reset,
    clear,

    async delete(_id: string): Promise<void> {
      // Base store has no driver; specialized stores override this.
      throw new Error("delete not implemented — use createAnnotationStore or createNoteStore");
    },

    async update(_item: T): Promise<void> {
      throw new Error("update not implemented — use createAnnotationStore or createNoteStore");
    },

    async create(data: Partial<T> & { id?: string }): Promise<T> {
      throw new Error("create not implemented — use createAnnotationStore or createNoteStore");
    },

    get maxItems() {
      return maxItems;
    },
    set maxItems(v: number) {
      maxItems = v;
    },

    get onCleanup() {
      return onCleanup;
    },
    set onCleanup(v) {
      onCleanup = v;
    },

    get getItemRange() {
      return getItemRange;
    },
    set getItemRange(v) {
      getItemRange = v;
    },
  };
}

// ─── Global singleton stores ─────────────────────────────────────────────-
//
// These automatically initialise from the global V2 driver as soon as it
// becomes available (set by idah-image-plugin.svelte on mount).
//
// Usage:
//   import { data } from "$lib/state/data.svelte";
//   data.annotations.preloadRange(-Infinity, Infinity);

import { getDriver } from "$lib/state/driver.svelte";
import { viewport } from "$lib/state/viewport.svelte";
import type { INoteRecord } from "$idah/v2/types";

let _annotations: AnnotationDataStore | null = $state(null);

let _noteList: INoteRecord[] = $state([]);
let _unsubNotes: (() => void) | null = null;
let _unsubSync: (() => void) | null = null;

// ── Deleted-annotation map ────────────────────────────────────────────────
// In-memory lookup from annotation id to its last known record (shape,
// category). Loaded from the local cache at plugin start and updated only when
// this tab deletes or restores an annotation. Deletions by other users appear
// after a reload, like every other change.
let _deletedAnnotations = $state<Map<string, AnnotationItem>>(new Map());

/** Load the entry's soft-deleted annotations (tombstones) from the local cache. */
export async function loadDeletedAnnotations(): Promise<void> {
  const driver = getDriver();
  try {
    const toms = await driver.annotations.fetch({ deleted: "true" });
    _deletedAnnotations = new Map(toms.map((t) => [t.id, t as AnnotationItem]));
  } catch {
    // Offline: keep whatever we have.
  }
}

/** The last known record of a soft-deleted annotation, if any. */
export function getDeletedAnnotation(id: string): AnnotationItem | undefined {
  return _deletedAnnotations.get(id);
}

/** Record a soft-deleted annotation (called when this tab deletes one). */
export function setDeletedAnnotation(item: AnnotationItem): void {
  const next = new Map(_deletedAnnotations);
  next.set(item.id, item);
  _deletedAnnotations = next;
}

/** Forget a soft-deleted annotation (called when this tab restores one). */
export function removeDeletedAnnotation(id: string): void {
  if (!_deletedAnnotations.has(id)) return;
  const next = new Map(_deletedAnnotations);
  next.delete(id);
  _deletedAnnotations = next;
}

/** Initialise the stores from the global driver. Call once after initDriver(). */
export function initDataStores(): void {
  const d = getDriver();
  if (!d) throw new Error("Driver not initialized — call initDriver() first");
  _annotations = createAnnotationStore(d.annotations);
  _annotations.preloadRange(-Infinity, Infinity);

  _unsubNotes = d.notes.onNotesChange((notes: INoteRecord[]) => {
    _noteList = notes;
  });

  // A save's response carries the annotation's new check result, which the host
  // writes into its cache. When the write queue settles, read the four
  // `label_config_*` fields back for the ids this tab wrote and upsert them into
  // this store, so the error icon and the entry statistics update without
  // reopening the entry. Only those fields are taken, never the user's.
  _unsubSync = d.onSyncChange((event) => {
    if (event.queued === 0) void refreshLabelConfigChecks();
  });

  // Load the entry's tombstones so note markers and the History panel can keep
  // showing soft-deleted annotations.
  void loadDeletedAnnotations();

  // onFocusNote is registered in NoteMarkers.svelte onMount
}

/**
 * Read the four `label_config_*` fields back for the annotations this tab wrote
 * since the last settle, and upsert only those fields into the store. The host
 * writes the check result into its cache from the write response; this picks it
 * up so the error icon and the entry statistics update without a reopen.
 *
 * The filter does not support an id list, so the entry's annotations are fetched
 * and the recorded ids picked out. A failed read keeps the ids for the next
 * settle.
 */
async function refreshLabelConfigChecks(): Promise<void> {
  const store = _annotations;
  if (!store || pendingCheckIds.size === 0) return;
  const ids = new Set(pendingCheckIds);
  pendingCheckIds.clear();
  try {
    const records = await getDriver().annotations.fetch();
    for (const record of records) {
      if (!ids.has(record.id)) continue;
      const item = store.items.find((a) => a.id === record.id);
      if (!item) continue;
      store.upsert({
        ...item,
        label_config_version_id: record.label_config_version_id,
        label_config_checked_version_id: record.label_config_checked_version_id,
        label_config_issues: record.label_config_issues,
        label_config_has_errors: record.label_config_has_errors,
      });
    }
  } catch {
    // Offline: keep whatever we have and retry on the next settle.
    for (const id of ids) pendingCheckIds.add(id);
  }
}

/** Cleanup note subscriptions — call from plugin.close(). */
export function destroyDataStores(): void {
  _unsubNotes?.();
  _unsubNotes = null;
  _unsubSync?.();
  _unsubSync = null;
  pendingCheckIds.clear();
  _annotations = null;
  _noteList = [];
}

/**
 * Reactive note list — kept in sync via onNotesChange.
 * Read-only accessor for the plugin's NoteMarkers component.
 */
export const notes = {
  get list(): INoteRecord[] { return _noteList; },
};

let _activeNoteId: string | null = $state(null);

/**
 * The currently selected/focused note ID.
 * Set by NoteMarkers when a marker is clicked.
 * NoteMarkers uses this to trigger the position-reporting rAF loop.
 */
export const activeNoteId = {
  get value(): string | null { return _activeNoteId; },
  set value(id: string | null) { _activeNoteId = id; },
};

/** Global stores — auto-initialised from the V2 driver. */
/**
 * Focus a note — center the annotation (or fit viewport),
 * set it as the active note, and notify the core.
 * The position-reporting $effect in NoteMarkers.svelte handles the follow-up
 * `reportNotePosition` call automatically.
 */
export function focusNote(note: INoteRecord): void {
  const driver = getDriver();

  // Clear any pending (ghost) note marker — we're focusing a real note now.
  // This prevents stale ghost markers from remaining in the viewport or
  // causing NoteMarkers to report the wrong overlay position.
  setPendingNoteScene(null);

  // 1. Select & center annotation if annotation-anchored
  if (note.anchor.anchor_type === "annotation" && note.anchor.annotation_id) {
    const ann = data.annotations?.items?.find(a => a.id === note.anchor.annotation_id);
    if (ann) {
      selection.selectAnnotation(ann);
      driver.command.call("idah-image:selection.center");
    } else {
      // Annotations not loaded yet — defer until they are
      const stop = $effect.root(() => {
        $effect(() => {
          const found = data.annotations?.items?.find(a => a.id === note.anchor.annotation_id);
          if (!found) return;
          selection.selectAnnotation(found);
          driver.command.call("idah-image:selection.center");
          stop();
        });
      });
    }
  } else {
    viewport.workspace.fitToViewport();
  }

  // 2. Set active note and notify core
  activeNoteId.value = note.id;
  driver.notes.selectNote(note.id);
  // reportNotePosition will follow automatically via NoteMarkers' $effect
}

export const data: {
  annotations: AnnotationDataStore | null;
} = {
  get annotations() {
    return _annotations;
  },
};

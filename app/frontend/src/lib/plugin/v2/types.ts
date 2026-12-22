// ---------------------------------------------------------------------------
// V2 Driver — Type definitions
// ---------------------------------------------------------------------------

import type { AccountSettingValue } from "@/data/model/setting/account_setting/types";

/**
 * A keyboard shortcut expressed as a canonical key-combination string.
 *
 * Format: `"ModifierA+ModifierB+Key"` where modifiers are sorted alphabetically.
 * When there are no modifiers, it's just the key name.
 *
 * Examples:
 *   - `"Delete"`
 *   - `"Control+Z"`
 *   - `"Control+Shift+Z"`
 *   - `"Control+Alt+ArrowRight"`
 *   - `"B"`
 *
 * Modifier names (matching KeyboardEvent properties):
 *   `"Alt"`, `"Control"`, `"Meta"`, `"Shift"`
 *
 * Key names use `KeyboardEvent.code` for non-letter keys
 * (`"Space"`, `"ArrowRight"`, `"Delete"`, …) and the uppercase letter
 * for letter keys (`"A"`, `"B"`, …).
 */
export type IShortcut = string;

// ─── Dataset info ─────────────────────────────────────────────────────────

export interface IDatasetInfo {
  id: string;
  name: string;
  modality: string;
  /** The label-config version the dataset points at, as loaded by the tool. */
  label_config_version_id?: string | null;
}

// ─── Project info ─────────────────────────────────────────────────────────

export interface IProjectInfo {
  id: string;
  name: string;
}

// ─── Media ────────────────────────────────────────────────────────────────

export interface IMediaInfo {
  id: string;
  resource: string;
  key: string;
  mime_type: string;
  filename: string;
  meta: Record<string, unknown>;
  url: string;
}

// ─── Sync event ───────────────────────────────────────────────────────────

export interface ISyncEvent {
  /** Number of operations still queued to sync with the backend. */
  queued: number;
}

// ─── Sync error event ────────────────────────────────────────────────────

export interface ISyncErrorEvent {
  /** Human-readable error message. */
  message: string;
  /** Optional error code for programmatic handling. */
  code?: string;
  /** Number of operations that failed and could not be retried. */
  failedCount?: number;
}

// ─── Mode change event ────────────────────────────────────────────────────

export interface IModeEvent {
  oldValue: string;
  newValue: string;
}

// ─── Commands ─────────────────────────────────────────────────────────────

/** Describes a registered command (meta-info returned by `getActiveCommands`). */
export interface ICommandDescriptor {
  /** Unique name of the command. */
  name: string;
  /** Group/category label for organising commands in the palette (e.g. "Viewport", "Selection"). */
  group?: string;
  /** Modes in which this command is available. */
  modes: string[];
  /** Optional keyboard shortcut — a canonical key-combination string. */
  shortcut: IShortcut | null;
  /** One-line description. */
  shortDescription: string | null;
  /** Long description. */
  longDescription: string | null;
  /**
   * Optional predicate: when present, the command is only considered active
   * (e.g. for shortcut execution or palette display) if this returns true.
   * For the palette, it's only evaluated when the current mode matches.
   */
  activeWhen?: () => boolean;
}

/** The action returned by a command callback. */
export interface ICommandAction {
  /** The command descriptor that produced this action. */
  readonly command: ICommandDescriptor;

  /** Perform the action. */
  do(): void;
  /** Revert the action (optional — if missing, won't be stacked). */
  undo?(): void;
  /** Whether this action can be combined with `previous`. */
  isCombinable(previous: ICommandAction): boolean;
  /** Combine with `previous` and return the merged action. */
  combine(previous: ICommandAction): ICommandAction;
}

/** Stack entry used internally by the command manager. */
export interface ICommandStackEntry {
  action: ICommandAction;
  timestamp: number;
}

// ─── Config (label schema) ───────────────────────────────────────────────

/**
 * A label value definition in the project config.
 * Mirrors the V1 `IConfigValue`.
 */
export interface IConfigValue {
  id: string;
  label: string;
  color: string | null;
  text_color: string | null;
  description?: string;
}

/** Supported property types. */
export type IConfigPropertyType = "text" | "integer" | "boolean" | "single-select" | "multi-select";

/** A single option inside a select property. */
export interface IConfigPropertyOption {
  id: string;
  label: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  styles?: Record<string, any>;
}

/** Format constraints for a property. */
export interface IConfigPropertyFormat {
  minimum?: number;
  maximum?: number;
  step?: number;
  info?: string;
  options?: IConfigPropertyOption[];
}

/** A property definition for a shape type. */
export interface IConfigProperty {
  id: string;
  label: string;
  description: string;
  type: IConfigPropertyType;
  required: boolean;
  visibility: boolean | [string, (string | number | boolean | string[])[]];
  format: IConfigPropertyFormat;
}

/** Shape config for a single shape type (values + properties). */
export interface IShapeConfig {
  values: IConfigValue[];
  properties: IConfigProperty[];
  /**
   * Display order of this shape within the Label Editor's configuration list.
   * Persisted as a value (object key order is not preserved by jsonb).
   * Optional for backward compatibility — legacy configs fall back to their
   * existing key order.
   */
  order?: number;
}

/**
 * Project configuration: maps shape types (e.g. "idah-video:bounding-box")
 * to their label lists and property schemas.
 */
export interface IConfig {
  [shape_type: string]: IShapeConfig;
}

/**
 * Project feedback configuration
 */
export interface IFeedbackItem {
  label: string;
  description: string | null;
}

export interface IFeedbackConfig {
  [key: string]: IFeedbackItem;
}

// ─── AST (conditional visibility) ────────────────────────────────────────

export type ASTValue = string | number | string[] | boolean | undefined;
export type ASTNodeValue = ASTValue | ASTNode | [ASTValue];
export type ASTNode = [string, ASTNodeValue[]];

// ─── Toolbar ──────────────────────────────────────────────────────────────

/**
 * A toolbar value that is either fixed or read from plugin state on every render.
 * Functions are re-evaluated whenever the toolbar re-renders — after a mode change or
 * `toolbar.invalidate()` — so call `invalidate()` after changing the state they read.
 */
export type ToolbarText = string | (() => string);

export interface IToolbarItem {
  /** Raw HTML/SVG string for the icon, or a function returning one (e.g. eye / eye-off). */
  icon: ToolbarText;
  /** Label for tooltips and dropdown items, or a function returning one. */
  label: ToolbarText;
  /** The mode this item belongs to (e.g. "default", "idah-video:bounding-box"). */
  mode: string;
  /**
   * Colon-delimited path to the item's flyout container. Items sharing a path render inside
   * the same dropdown — e.g. `mode.mask_brush` and `mode.mask_polygon` both use `"mask"` to
   * collapse under one brush button. A deeper path like `"mask:brush"` nests a `brush`
   * subgroup under a top-level `mask` group. `null` (or omitted) renders the item as a
   * standalone button.
   */
  group: string | null;
  /** Click handler. */
  onClick: Unsubscribe;
  /**
   * Optional button variant when the item is toggled (e.g. "success" for green,
   * "destructive" for red). Defaults to "default" (primary color).
   */
  toggledVariant?: string;
  /**
   * Optional styling for the item when it is not toggled. `"destructive"` renders it in the
   * destructive colour (e.g. "Clear All").
   */
  variant?: "destructive";
  /** Inside a group dropdown, draw a separator line above this item. */
  separatorBefore?: boolean;
  /**
   * Toolbar section (e.g. "select", "draw", "check"). Top-level buttons are separated by a
   * divider wherever the section changes. Omit to stay in the unnamed section.
   */
  section?: string;
  /**
   * Optional command name for shortcut lookup.
   * If provided, the toolbar item's shortcut will be fetched from the command registry.
   */
  name?: string;
  /**
   * Predicate — toolbar hides the item when `visibleWhen` returns `false`.
   * Default: always true.
   */
  visibleWhen?: () => boolean;
  /**
   * Predicate — when true the item is rendered in a "pressed" (active) state.
   * Default: false.
   */
  whenToggled?: () => boolean;
}

/**
 * A group of toolbar items rendered as a single collapsed button + chevron that opens a
 * dropdown. Produced by the manager from item `group` paths — plugins never construct these
 * directly. Groups may nest (a group's children can themselves be groups).
 */
export interface IToolbarGroupNode {
  kind: "group";
  /** Full colon path, e.g. "mask". */
  path: string;
  /** Last path segment, used as the label when the group has no `label`. */
  segment: string;
  /** Title from `toolbar.defineGroup` — shown as the dropdown header and trigger tooltip. */
  label?: string;
  /** Icon from `toolbar.defineGroup` — shown on the trigger while no child is toggled. */
  icon?: string;
  /** Accent predicate from `toolbar.defineGroup`. See {@link ToolbarGroupOptions.whenAccented}. */
  whenAccented?: () => boolean;
  /** Accent colour from `toolbar.defineGroup`. See {@link ToolbarGroupOptions.accentVariant}. */
  accentVariant?: "success" | "destructive";
  /** Section from `toolbar.defineGroup`, else its first item's. See {@link IToolbarItem.section}. */
  section?: string;
  children: IToolbarNode[];
}

/** Display metadata for a toolbar group, registered with `toolbar.defineGroup`. */
export interface ToolbarGroupOptions {
  /** Title shown at the top of the group's dropdown and as the trigger tooltip. */
  label?: string;
  /** Raw HTML/SVG icon for the collapsed trigger while no child is toggled. */
  icon?: string;
  /**
   * When it returns true and no child is toggled, the collapsed trigger gets a light tint
   * of `accentVariant` — e.g. to show that the entry already has data for this group's tools.
   * Re-evaluated like `whenToggled`, so call `toolbar.invalidate()` when its inputs change.
   */
  whenAccented?: () => boolean;
  /** Colour of the light tint. Default: `"success"` (green). */
  accentVariant?: "success" | "destructive";
  /** Toolbar section of the collapsed button. Default: the section of its first item. */
  section?: string;
}

/** A single standalone toolbar item (leaf). */
export interface IToolbarLeafNode {
  kind: "item";
  item: IToolbarItem;
}

/** Either a standalone item or a nested group, as consumed by the toolbar renderer. */
export type IToolbarNode = IToolbarLeafNode | IToolbarGroupNode;

// ─── Annotation / Notes ───────────────────────────────────────────────────

/** Operators for filter values. */
export interface IRangeOp {
  gte?: string | number;
  gt?: string | number;
  lte?: string | number;
  lt?: string | number;
  eq?: string | number;
  neq?: string | number;
}

export type IFilterValue = string | number | IRangeOp | { in: (string | number)[] };

export interface IFilter {
  [field: string]: IFilterValue;
}

// ─── Annotation metadata ────────────────────────────────────────────────

/**
 * Annotation metadata — flat wrapper for the DB `metadata` JSONB column.
 *
 * Annotations sharing the same `group_id` are rendered as a single track
 * in the timeline. When absent, the annotation's own `id` is used as fallback.
 */
export interface IAnnotationMetadata {
  group_id?: string;
  parent_id?: string;
  [key: string]: unknown;
}

// ─── Annotation value ──────────────────────────────────────────────────

/**
 * Base annotation properties payload (maps to DB `properties` JSONB column).
 * This is a generic base; specific modalities extend it
 * (e.g. IVideoAnnotationValue for video).
 */
export interface IAnnotationValue {
  [key: string]: unknown;
}

// ─── Annotation record ─────────────────────────────────────────────────

/**
 * A raw annotation record as stored and returned by the driver.
 *
 * Generic over two type parameters to mirror the DB structure:
 * - `ShapeArgs`  – the `shape_args` JSONB column (polygon, bbox, …)
 * - `Properties` – the `properties` JSONB column (property values, …)
 */
/** Severity of a stored label-configuration check issue. */
export type ILabelConfigIssueSeverity = "error" | "warning";

/**
 * One issue the server stored for an annotation (see `AnnotationValidator`).
 * `code` is one of the fixed issue codes, `path` locates it (e.g. `properties.foo`).
 */
export interface ILabelConfigIssue {
  code: string;
  severity: ILabelConfigIssueSeverity;
  path?: string;
}

/**
 * The read-only label-config check fields a create/update write response can
 * carry, plus the annotation they belong to. Emitted by
 * `IIdahDriverV2#onLabelConfigCheckUpdated` after they were written into the
 * tool's cache.
 */
export interface ILabelConfigCheckUpdate {
  id: string;
  label_config_version_id?: string | null;
  label_config_checked_version_id?: string | null;
  label_config_issues?: ILabelConfigIssue[] | null;
  label_config_has_errors?: boolean | null;
}

export interface IAnnotationRecord<ShapeArgs = Record<string, unknown>, Properties = Record<string, unknown>> {
  id: string;

  /**
   * Shape type — corresponds to the DB `shape_type` text column.
   * Type-specific (e.g. IVideoAnnotationShape for video).
   */
  shape_type: string;

  /**
   * Shape geometry — corresponds to the DB `shape_args` JSONB column.
   * Type-specific (e.g. IVideoAnnotationShape for video).
   */
  shape_args: ShapeArgs;

  /**
   * The annotation category — corresponds to the DB `category` text column.
   */
  category: string;

  /**
   * The annotation properties — corresponds to the DB `properties` JSONB column.
   * Contains property values, etc.
   */
  properties?: Properties;

  /**
   * Annotation metadata — corresponds to the DB `metadata` JSONB column.
   */
  metadata?: IAnnotationMetadata;

  deleted_at?: Date | null;
  deleted_by_id?: string | null;

  created_by_id?: string;
  created_at?: Date;
  updated_at?: Date;

  /** Server-set version, bumped on every write. Absent on locally-built records until the next sync. */
  version?: number;

  // ── Label configuration check (written by the server, read-only here) ──

  /** The version this annotation last passed (its own stamp). */
  label_config_version_id?: string | null;
  /** The version the stored issues were computed against. */
  label_config_checked_version_id?: string | null;
  /** The issues the server stored for this annotation (errors and warnings). */
  label_config_issues?: ILabelConfigIssue[] | null;
  /** Whether the stored issues contain an error. */
  label_config_has_errors?: boolean | null;

  /** Allow extensibility. */
  [key: string]: unknown;
}

// ─── Note record ─────────────────────────────────────────────────────────

/**
 * Note anchor — describes what the note is attached to and where.
 * The `position` field is plugin-opaque; the core stores and forwards it as-is.
 */
export interface INoteAnchor {
  /** Where the note is anchored: to the entry or to a specific annotation. */
  anchor_type: "entry" | "annotation";

  /** The annotation this note is attached to, or null for entry-level notes. */
  annotation_id?: string | null;

  /**
   * Plugin-opaque position data. Core stores and forwards as-is.
   * - annotation anchor: normalised offset from annotation centroid
   * - entry anchor: plugin-defined (frame + normalised coords, etc.)
   * Maps directly to the `position` JSONB column — no backend changes needed.
   */
  position?: unknown;
}

/**
 * Screen position reported by the plugin for overlay placement.
 * Uses plugin-container-relative pixels.
 * `x`/`y` are undefined when the note is out of context — hide overlay without deselecting.
 * `noteId` is null when reporting position for a pending creation.
 */
export interface INoteScreenPosition {
  noteId: string | null;
  x?: number;
  y?: number;
}

/**
 * A comment within a note's thread.
 * Stored as a separate NoteComment record on the backend.
 */
export interface INoteComment {
  id: string;
  note_feed_id: string;
  content_md: string;
  created_by_email: string;
  created_at: string;
  updated_at: string;
  edited_at: string | null;
}

/**
 * A note record as transmitted between core and plugin.
 * All spatial/temporal position info lives inside the opaque `anchor.position`.
 */
export interface INoteRecord {
  id: string;

  /** The anchor — what and where this note is attached to. */
  anchor: INoteAnchor;

  /** Markdown content of the initial note (first message in the thread). */
  content_md?: string | null;

  /** Feedback keys */
  feedback_keys?: string[] | null;

  /** Whether the note thread is resolved. */
  resolved?: boolean;

  /** Whether the note is pending or resolved. */
  status?: "pending" | "resolved";

  created_by_email?: string;
  created_at?: string;
  updated_at?: string;
  edited_at?: string | null;

  /** Allow extensibility. */
  [key: string]: unknown;
}

// ─── V2 Driver — Annotation change history ────────────────────────────────

/** One recorded annotation change. `changes` is present when `fields` includes "changes". */
export interface IAnnotationChange {
  id: string;
  annotation_id: string;
  account_id: number | null;
  account_email: string | null;
  op: "baseline" | "created" | "updated" | "deleted" | "restored";
  version: number;
  /** Epoch ms, parsed explicitly from the API value (second precision, not ISO). */
  changed_at: number;
  /** Diff payload: [op, path, old, new] entries. Only set when `fields` includes "changes". */
  changes?: ["+" | "-" | "~", string, unknown, unknown][];
  /**
   * The label-config versions this row's `changes` reference, keyed by version
   * id, resolved to their number, owner and (for a template version) the
   * template's name. A version that no longer exists is absent. Present when
   * `fields` includes "label_config_versions".
   */
  label_config_versions?: Record<string, ILabelConfigVersionLabel> | null;
}

/** One resolved label-config version referenced by a history row. */
export interface ILabelConfigVersionLabel {
  version: number;
  owner: "template" | "dataset";
  template_name: string | null;
}

/**
 * Query for the annotation change history, mirroring the backend
 * `/annotation_changes` index endpoint. `entry_id` is always bound by the
 * driver. Filters use the raw API keys; time values are epoch-ms and are
 * converted to ISO by the adapter. Include `changes` in `fields` to get the
 * diff payload.
 */
export interface IChangesQuery {
  /** Raw API filters (keys mirror the backend's allowed_filters). */
  filters?: {
    annotation_id__in?: string[];
    id__in?: string[];
    op__in?: IAnnotationChange["op"][];
    changed_at__gte?: number;
    changed_at__lte?: number;
  };
  /** Sort fields, newest first by default (`-changed_at`). */
  sort?: string[];
  /** Page number, 1-based (default 1). */
  page?: number;
  /** Page size (default 50, server max 1000). */
  size?: number;
  /** Sparse fieldset; include `changes` to get the diff payload. */
  fields?: IAnnotationChangeField[];
  /** Request the true total count. */
  count?: boolean;
}

/** A selectable field on an annotation change row. */
export type IAnnotationChangeField =
  | "annotation_id"
  | "account_id"
  | "account_email"
  | "op"
  | "version"
  | "changed_at"
  | "changes"
  | "label_config_versions";

export interface IChangesResult {
  items: IAnnotationChange[];
  total: number;
  /** True when the server's count is a lower bound (rows exist past it). */
  hasMore: boolean;
}

// ─── V2 Driver — Annotations submodule ────────────────────────────────────

export interface IAnnotationsDriverV2<ShapeArgs = Record<string, unknown>, Properties = Record<string, unknown>> {
  /**
   * Register a virtual (computed) field. The callback receives the raw annotation
   * and returns the computed value. Virtual fields can be used in filters.
   */
  registerField(name: string, fn: (ann: IAnnotationRecord<ShapeArgs, Properties>) => unknown): void;

  /** Fetch annotations, optionally filtered. */
  fetch(filter?: IFilter): Promise<IAnnotationRecord<ShapeArgs, Properties>[]>;

  /** Update a single annotation. */
  update(id: string, data: Partial<IAnnotationRecord<ShapeArgs, Properties>>): Promise<void>;

  /** Delete a single annotation. */
  delete(id: string): Promise<void>;

  /** Restore a soft-deleted annotation; local-first, enqueued like all writes. The backend failure surfaces via onSyncError. */
  restore(id: string): Promise<void>;

  /** Create a new annotation (id is auto-generated via uuidv7). */
  create(data: IAnnotationRecord<ShapeArgs, Properties>): Promise<IAnnotationRecord<ShapeArgs, Properties>>;

  /**
   * Write (upsert) or delete a single child-record (annotation_shape) row.
   *
   * `value` must be a non-null object (upsert) or `null` (delete).  A null
   * value is idempotent — deleting a non-existent key succeeds silently.
   *
   * This is a generic keyed-child-record capability, not tied to any specific
   * plugin.  Any plugin may use it (e.g. idah-video for per-frame data).
   */
  setShape(annotationId: string, key: string, value: object | null): Promise<void>;
  setShapes(annotationId: string, entries: Array<{ key: string; value: object | null }>): Promise<void>;

  /**
   * Read the entry's annotation change history, newest first. `size` defaults
   * to 50. Each call queries the backend directly and returns the page, the
   * server's count (`total`), and whether rows exist past that count
   * (`hasMore`).
   */
  changes(query?: IChangesQuery): Promise<IChangesResult>;

  /** Rebuild an annotation as it was at a past version. */
  version(id: string, version: number): Promise<IAnnotationRecord<ShapeArgs, Properties>>;
}

// ─── V2 Driver — Notes submodule ──────────────────────────────────────────

/**
 * Push-based observer interface for notes.
 * The core owns all note data; the plugin owns the viewport.
 * The plugin receives notes, displays markers, and reports screen positions back.
 * It never reads or writes note data directly.
 */
export interface INotesDriverV2 {
  // ── Core → Plugin (observers) ──────────────────────────────────────────

  /**
   * Fires immediately on registration with the current note list,
   * then again on any change (create / update / delete).
   * The plugin uses this to seed and maintain its local store.
   */
  onNotesChange(cb: (notes: INoteRecord[]) => void): Unsubscribe;

  /**
   * Fires when the core wants the plugin to navigate to a note.
   * The plugin should seek to the note's anchor position and then
   * call `reportNotePosition` once the viewport has settled.
   */
  onFocusNote(cb: (note: INoteRecord | null) => void): Unsubscribe;

  // ── Plugin → Core (commands) ───────────────────────────────────────────

  /**
   * Report the screen position of a marker for overlay placement.
   * `noteId` is null when reporting position for a pending creation.
   * `x`/`y` are undefined when the note is out of context — signals
   * the core to hide the overlay without deselecting the note.
   */
  reportNotePosition(position: INoteScreenPosition): void;

  /**
   * Called when the user clicks a marker in the plugin viewport.
   * Pass `null` to deselect.
   */
  selectNote(noteId: string | null): void;

  /**
   * Called when the user clicks in the viewport with the note tool active.
   * The anchor describes what the new note should be attached to.
   */
  requestCreateNote(anchor: INoteAnchor): void;
}

// ─── V2 Driver — Command submodule ────────────────────────────────────────

export interface ICommandDriverV2 {
  /**
   * Register a command.
   * @param opts.name      Unique command name.
   * @param opts.modes     Array of mode names where this command is active.
   * @param opts.shortcut  Optional keyboard shortcut — a canonical key-combination string
   *                  (e.g. `"Control+Z"`, `"Delete"`, `"Control+Shift+Z"`).
   * @param opts.shortDescription Short description (displayed in menus).
   * @param opts.longDescription  Long description.
   * @param opts.callback  Factory that returns an ICommandAction when called.
   * @param opts.group     Optional group/category label for the palette.
   * @param opts.activeWhen Optional predicate: only active when returns true.
   *                   Evaluated for shortcuts and palette visibility.
   * @throws If a command with the same name is already registered.
   */
  register(opts: {
    name: string;
    modes: string[];
    shortcut: IShortcut | null;
    shortDescription: string | null;
    longDescription: string | null;
    callback: (opts?: Record<string, unknown>) => ICommandAction;
    group?: string;
    activeWhen?: () => boolean;
  }): void;

  /** Execute a registered command by name. Adds it to the undo stack if `undo` is present. */
  call(name: string, ...opts: Record<string, unknown>[]): void;

  /** Undo the last `count` commands (default 1). Returns true if anything was undone. */
  undo(count?: number): boolean;

  /** Redo the last `count` commands (default 1). Returns true if anything was redone. */
  redo(count?: number): boolean;

  /** Return the current undo / redo stacks (each up to `n` entries). */
  history(n?: number): { undo: ICommandStackEntry[]; redo: ICommandStackEntry[] };

  /** Subscribe to undo/redo stack changes. Returns unsubscribe function. */
  onStackChange(cb: () => void): () => void;

  /** Return commands whose mode list includes the current mode. */
  getActiveCommands(): ICommandDescriptor[];

  /** Return a single command descriptor by name, or undefined if not found. */
  getCommand(name: string): ICommandDescriptor | undefined;

  /**
   * Return the human-readable shortcut label for a command name, or undefined
   * if the command has no shortcut or doesn't exist.
   */
  getShortcut(name: string): string | undefined;

  /**
   * Return ALL registered commands grouped by their `group` field,
   * regardless of mode or shortcut. Commands without a group are placed
   * under "General". Used by the command palette to display every available
   * command.
   *
   * @param currentMode When provided, only commands matching this mode
   *                    (and passing activeWhen) are returned.
   */
  getAllCommands(currentMode?: string): Map<string, ICommandDescriptor[]>;

  /** Whether the command palette dialog is currently open. */
  isPaletteOpen(): boolean;

  /** Open or close the command palette. Omit value to toggle. */
  openPalette(open?: boolean): void;

  /** Whether there are actions to undo. */
  canUndo(): boolean;

  /** Whether there are actions to redo. */
  canRedo(): boolean;

  /** Listen for palette open/close changes. Returns unsubscribe function. */
  onPaletteChange(cb: (open: boolean) => void): () => void;

  // ── Keyboard resolution ────────────────────────────────────────────────

  /**
   * Resolve a KeyboardEvent against the registered shortcuts for a given mode.
   * If a matching command is found, it is executed via `call()`.
   * Returns `true` if a shortcut was matched (event should be consumed),
   * `false` otherwise.
   */
  resolveKeyEvent(event: KeyboardEvent, mode: string): boolean;

  /**
   * Return the flat key-combination → command name map for a given mode.
   * This is what the keyboard handler uses for O(1) event dispatch.
   *
   * Example return value:
   * ```json
   * {
   *   "Control+Z": "undo",
   *   "Control+Shift+Z": "redo",
   *   "Space": "viewport.play",
   *   "Delete": "selection.delete"
   * }
   * ```
   */
  getKeyMapForMode(mode: string): Record<string, string>;

  /**
   * Return a consolidated reference list of all registered shortcuts
   * across all modes, for use in the command palette.
   * Same shape as `IActivityContext.shortcutReferences`.
   */
  getShortcutReferences(): Record<string, { label: string; description: string; keyCombinations: string[] }>;
}

// ─── V2 Driver — Toolbar submodule ────────────────────────────────────────

export interface ToolbarItemOptions {
  /** Raw HTML/SVG string for the icon, or a function returning one. See {@link ToolbarText}. */
  icon: ToolbarText;
  /** Label for tooltips and dropdown items, or a function returning one. */
  label: ToolbarText;
  /**
   * One or more modes this item belongs to.
   * The item will be visible in any matching mode.
   */
  modes: string | string[];
  /**
   * Colon-delimited path to the item's flyout container. Items sharing a path collapse into
   * one dropdown button; a deeper path nests subgroups. `null` (or omitted) renders a
   * standalone button. See {@link IToolbarItem.group}.
   */
  group: string | null;
  /** Click handler. */
  onClick: Unsubscribe;
  /**
   * Optional command name for shortcut lookup.
   * If provided, the toolbar item's shortcut will be fetched from the command registry.
   */
  name?: string;
  /**
   * Optional predicate — when returns `false`, the item is hidden.
   * Default: always visible.
   */
  visibleWhen?: () => boolean;
  /**
   * Optional predicate — when `true` the item renders in a "pressed" (active) state.
   * Default: `false`.
   */
  whenToggled?: () => boolean;
  /**
   * Optional button variant when the item is toggled (e.g. "success" for green,
   * "destructive" for red). Defaults to "default" (primary color).
   */
  toggledVariant?: string;
  /**
   * Optional styling for the item when it is not toggled. `"destructive"` renders it in the
   * destructive colour (e.g. "Clear All").
   */
  variant?: "destructive";
  /** Inside a group dropdown, draw a separator line above this item. */
  separatorBefore?: boolean;
  /**
   * Toolbar section (e.g. "select", "draw", "check"). Top-level buttons are separated by a
   * divider wherever the section changes. Omit to stay in the unnamed section.
   */
  section?: string;
}

export interface IToolbarDriverV2 {
  /**
   * Add a toolbar item using a descriptor object.
   */
  add(options: ToolbarItemOptions): void;

  /**
   * Reorder groups for a given mode. Buttons and groups otherwise appear in registration
   * order (a group at its first item's position); the groups listed here are rearranged
   * among the slots that groups occupy. Names that are not groups are ignored.
   */
  orderGroups(mode: string, groups: string[]): void;

  /**
   * Give a group (by its full colon path) display options: a title (dropdown header and
   * trigger tooltip), a resting icon, a light accent tint (`whenAccented`, `accentVariant`)
   * and a toolbar section. See {@link ToolbarGroupOptions}.
   */
  defineGroup(path: string, options: ToolbarGroupOptions): void;

  /**
   * Return the toolbar as a node tree for the given mode — standalone items as leaves,
   * colon-path items folded into nested group nodes. Consumed by the header renderer.
   */
  getNodesForMode(mode: string): IToolbarNode[];

  /** Monotonically increasing counter for toggle state invalidation. */
  readonly revision: number;

  /** Notify that toggle states may have changed. */
  invalidate(): void;
}

// ─── V2 Driver — Account settings submodule ───────────────────────────────

export type { AccountSettingValue } from "@/data/model/setting/account_setting/types";

/**
 * Loads & persists the current user's account settings. A generic store
 * (themes / prefs later); today it backs command-palette shortcut overrides.
 */
export interface IAccountSettingsDriverV2 {
  /** Load all of the current user's account settings into memory. */
  load(accountId: string): Promise<void>;

  /**
   * Read a setting in the active plugin's namespace, or undefined if not
   * loaded.
   */
  get<T extends AccountSettingValue>(key: string): T | undefined;

  /**
   * Create-or-update a setting in the active plugin's namespace. The row is
   * created on first write and updated afterward.
   */
  upsert(key: string, value: AccountSettingValue): Promise<void>;

  /**
   * The live command-name → shortcut override map. Stable reference, mutated
   * in place — safe to hold onto and read reactively.
   */
  getShortcutOverrides(): Record<string, string>;

  /** Set (and persist) a shortcut override for a command. */
  setShortcut(name: string, shortcut: string): Promise<void>;

  /** Remove (and persist) a single command's override, reverting to default. */
  resetShortcut(name: string): Promise<void>;

  /** Clear (and persist) all overrides, reverting every command to default. */
  resetAll(): Promise<void>;
}

// ─── V2 Driver — Settings submodule ───────────────────────────────────────

/**
 * A single plugin-defined setting exposed in the core topbar Settings menu.
 *
 * The value lives entirely in the plugin (state + persistence + how it's
 * applied to rendering). Core is a dumb renderer: it maps the declared `type`
 * to one of the controls it makes available, reads via `get`, writes via
 * `set` — it never learns what the setting means.
 *
 * ── ADDING A NEW CONTROL TYPE ──────────────────────────────────────────────
 * Core owns the widgets, so a new control is a small, three-step change:
 *   1. Add a `IXxxSetting extends ISettingItemBase` interface here, with its
 *      own `type` literal, its render fields, and `get()`/`set()` (the value
 *      shape is per-control — slider is number, options is string, …).
 *   2. Add it to the `ISettingItem` union below.
 *   3. Add a matching `{#if item.type === "xxx"}` branch in the renderer
 *      (annotation-header-bar-actions.svelte) — see the note there.
 * Plugins do NOT keep a typed copy of these descriptor types (see the "lean
 * by choice" note in each plugin's `src/idah/v2/types.ts`) — they pass plain
 * objects and opt in to a control simply by declaring that `type`.
 * ───────────────────────────────────────────────────────────────────────────
 */

/** Fields shared by every setting control. */
export interface ISettingItemBase {
  /** Stable key within the group (e.g. "video-opacity"). */
  key: string;
  /** Display label for the control. */
  label: string;
  /** Optional description shown behind a hover "?" icon next to the label. */
  description?: string;
  /**
   * Optional sub-section header within the section. Items sharing the same
   * `subSection` value are rendered under a sub-header; items without one
   * are shown directly under the section header with no sub-header.
   */
  subSection?: string;
  /**
   * When true, the control is rendered inline on the sub-section header line
   * instead of as its own row. Useful for on/off toggles that control the
   * sub-section.
   */
  subSectionHeader?: boolean;
  /**
   * When true (or a function that returns true), the control is greyed out
   * and cannot be interacted with. Used for settings that depend on another
   * control's state (e.g. grid size/opacity when the grid is off).
   */
  disabled?: boolean | (() => boolean);
}

/** A slider control (continuous numeric value). */
export interface ISliderSetting extends ISettingItemBase {
  /** Discriminant — the control the plugin wants core to render. */
  type: "slider";
  /** Slider bounds — required because core renders the widget. */
  min: number;
  max: number;
  step: number;
  /** Optional default value — when set, the sub-section header shows a "Reset"
   * button that restores every item in that sub-section to its declared default. */
  default?: number;
  /** Read the current value (plugin-owned). */
  get(): number;
  /** Write a new value (plugin-owned). */
  set(value: number): void;
}

/** A segmented single-choice control (N options rendered as buttons). */
export interface IOptionsSetting extends ISettingItemBase {
  /** Discriminant — the control the plugin wants core to render. */
  type: "options";
  /** The selectable options, rendered as a segmented button group. */
  options: { value: string; label: string }[];
  /** Optional default value — when set, the sub-section header shows a "Reset"
   * button that restores every item in that sub-section to its declared default. */
  default?: string;
  /** Read the currently-selected option value (plugin-owned). */
  get(): string;
  /** Write the selected option value (plugin-owned). */
  set(value: string): void;
}

/** A switch/toggle control (on/off boolean). */
export interface ISwitchSetting extends ISettingItemBase {
  /** Discriminant — the control the plugin wants core to render. */
  type: "switch";
  /** Optional default value — when set, the sub-section header shows a "Reset"
   * button that restores every item in that sub-section to its declared default. */
  default?: boolean;
  /** Read the current value (plugin-owned). */
  get(): boolean;
  /** Write a new value (plugin-owned). */
  set(value: boolean): void;
}

/** What consumers hold and the renderer narrows on `type`. Grows per control. */
export type ISettingItem = ISliderSetting | IOptionsSetting | ISwitchSetting;

/**
 * A group of settings under one section. `section` is a raw key (e.g.
 * "idah-video") that core humanizes for the menu header.
 */
export interface ISettingGroup {
  section: string;
  items: ISettingItem[];
}

/** Contributes setting groups. Registered by plugins via `driver.settings.register`. */
export interface ISettingProvider {
  collect(): ISettingGroup[];
}

/**
 * The PLUGIN-FACING settings contract — exactly what `driver.settings` exposes
 * to a plugin, and nothing more.
 *
 * Core-only capabilities (`collect`, `revision` — used by the topbar renderer)
 * deliberately live on the concrete `SettingsDriverAdapter` instead, reached by
 * core via `driver.settingsAdapter`. This mirrors how `notes` splits the narrow
 * `INotesDriverV2` (handed to plugins via `sealed()`) from the full
 * `NotesDriverAdapter` (kept for core).
 */
export interface ISettingsDriverV2 {
  /** Register a setting provider (e.g. a plugin's opacity settings). */
  register(provider: ISettingProvider): void;
  /**
   * Notify core that a setting value changed from ANY source (a keyboard
   * shortcut, the command palette, or the settings UI itself). The plugin calls
   * this after mutating a setting; core — which cannot reactively read the
   * plugin's own reactive state across the bundle boundary — re-reads the
   * affected values while its settings menu is open.
   * Bumps the adapter's `revision` counter — the same mechanism and name as
   * `toolbar.invalidate()`.
   */
  invalidate(): void;
}

// ─── V2 Driver — Stats submodule ──────────────────────────────────────────

// /** Badge variants for stat tags — mirrors BadgeVariant from the UI badge component. */
export type IStatTagVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "destructive-outline"
  | "outline"
  | "warning"
  | "success"
  | "info"
  | "gray";

/** A small badge rendered next to a stat row label (e.g. "Deleted" for orphan categories). */
export interface IStatTag {
  label: string;
  variant: IStatTagVariant;
}

/**
 * A single computed statistic for the entry-stats modal.
 *
 * Stats are grouped into sections (by `section`) for display. Core stats
 * (annotation/category/shape counts) are produced by the driver itself;
 * modality-specific stats (e.g. video duration/fps) are contributed by the
 * active plugin via `register()` — so the modal stays free of plugin knowledge.
 */
export interface IStatEntry {
  /** Dotted stat key, e.g. "category.cat.count" or "video.fps". */
  key: string;
  /** Display value (already stringified). */
  value: string;
  /** Grouping key for the section this stat belongs to, e.g. "category". */
  section: string;
  /** Optional display name for the section; falls back to a humanized `section`. */
  sectionHeader?: string;
  /** Optional right-column header for the section, e.g. "Count". */
  unitHeader?: string;
  /** Optional explicit row label; falls back to a humanized key remainder. */
  label?: string;
  /** Optional ordering within the section; rows with an `order` sort by it
   *  (then by key), rows without one sort after them by key. */
  order?: number;
  /** Optional badges rendered next to the row label. */
  tags?: IStatTag[];
}

/** Contributes a set of stats. Registered by plugins via `driver.stats.register`. */
export interface IStatProvider {
  collect(): IStatEntry[] | Promise<IStatEntry[]>;
}

export interface IStatsDriverV2 {
  /** Register a stat provider (e.g. plugin-specific stats). */
  register(provider: IStatProvider): void;
  /** Collect all stats — built-in core stats plus every registered provider. */
  collect(): Promise<IStatEntry[]>;
}

export interface IEntryWorkTime {
  accountId: number;
  email: string | null;
  wfStep: string;
  seconds: number;
  sessionStartedAt: Date | null;
}

// ─── V2 Driver — Complete interface ──────────────────────────────────────

export interface IIdahDriverV2<ShapeArgs = Record<string, unknown>, Properties = Record<string, unknown>> {
  // ── Activity context ──────────────────────────────────────────────────
  readonly id: string;
  readonly entryName: string;
  readonly dataset: IDatasetInfo;
  readonly project: IProjectInfo;
  readonly media: IMediaInfo;
  readonly workflowStep: string;
  readonly entryStatus: string;
  readonly timeTracking: Record<string, number> | null;
  readonly workTimes: IEntryWorkTime[];
  readonly mode: string;

  setMode(mode: string): void;
  onModeChange(cb: (event: IModeEvent) => void): Unsubscribe;

  /**
   * Fire-and-forget activity ping for time tracking.
   * Sends POST /entries/{id}/activity at most once per 2-minute slot.
   */
  notifyActivity(): void;

  // ── Lifecycle callbacks ───────────────────────────────────────────────
  onReady(cb: () => void): void;
  onSyncChange(cb: (event: ISyncEvent) => void): Unsubscribe;
  onSyncError(cb: (event: ISyncErrorEvent) => void): Unsubscribe;

  // ── Project label config ─────────────────────────────────────────────
  readonly config: IConfig;

  /**
   * Returns the config for a shape type with properties already filtered
   * by visibility rules against the given value.
   */
  getFilteredConfig(shapeType: string, value: Record<string, unknown>, objectName?: string): IShapeConfig | undefined;

  // ── Label configuration check (host shared module) ─────────────────────

  /**
   * Whether every required property in `properties` has a value that conforms
   * to its format. Properties are expected to already be filtered by visibility
   * (see `getFilteredConfig`). This is the single host implementation the plugins
   * call; it keeps today's plugin behaviour, quirks included.
   */
  requiredFullfilled(value: Record<string, unknown> | undefined, properties?: IConfigProperty[]): boolean;

  /**
   * Whether a value conforms to a property's format. A property with an unknown
   * type fails every format check. Single host implementation (see
   * `requiredFullfilled`).
   */
  conformToformat(value: string | number | string[] | boolean | undefined, property: IConfigProperty): boolean;

  /**
   * The display label for a stored label-config issue code (e.g. "Label not
   * found"). Unknown codes fall back to the code itself. The single host source
   * of the labels, so the plugins' tooltips and the stats modal agree.
   */
  labelConfigIssueLabel(code: string): string;

  /**
   * Fired after a create/update response's label-config check fields were
   * written into the tool's cache, so a plugin can refresh the affected
   * annotation's row (its error icon and the entry statistics).
   */
  onLabelConfigCheckUpdated(cb: (update: ILabelConfigCheckUpdate) => void): Unsubscribe;

  // ── Sub-modules ───────────────────────────────────────────────────────
  readonly command: ICommandDriverV2;
  readonly toolbar: IToolbarDriverV2;
  readonly annotations: IAnnotationsDriverV2<ShapeArgs, Properties>;
  readonly notes: INotesDriverV2;
  readonly accountSettings: IAccountSettingsDriverV2;
  readonly stats: IStatsDriverV2;
  readonly settings: ISettingsDriverV2;

  // ── Keyboard dispatch ──────────────────────────────────────────────────

  /**
   * Top-level keyboard event dispatcher.
   * Delegates to `command.resolveKeyEvent()` using the current mode.
   * The Svelte component should call this from its `keydown` handler.
   * Returns `true` if the event was handled (caller should `preventDefault`).
   */
  handleKeydown(event: KeyboardEvent): boolean;
}

// ─── Utility ──────────────────────────────────────────────────────────────

export type Unsubscribe = () => void;

// Plugin interface
export interface IPluginDriver {
  // Unique name of the activity
  get name(): string;
  // Label (displayed to the user)
  get label(): string;
  // Short description of the activity
  get description(): string;

  // Just a versioning system (?)
  get version(): string;

  get type(): string;

  init(driver: IIdahDriverV2): void;
  render(parent: HTMLElement): void;
  close(): void;
}

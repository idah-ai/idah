// ---------------------------------------------------------------------------
// removed-tool.test.ts — the removed-tool rule and its delete path.
//
// Covers: drawn shapes and tags whose tool was removed are found; a tool that
// is still configured (even with a removed category) and deleted annotations
// are not; "delete all" goes through the shared selection-delete command as a
// single undoable action and never the delete-all command; locked rows are
// never among the deletable ids.
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { IConfig } from "$idah/v2/types";

// ─── Mocks (needed to import the real selection.delete command) ────────────

const { items, mockDelete, mockRestore, mockDeselect, mockWarningToast, mockConfirmDelete } = vi.hoisted(() => {
  const items: { id: string; shape_type: string; category?: string }[] = [];
  return {
    items,
    mockDelete: vi.fn(async (id: string) => {
      const i = items.findIndex((x) => x.id === id);
      if (i >= 0) items.splice(i, 1);
    }),
    mockRestore: vi.fn(async (rec: { id: string }) => {
      if (!items.some((x) => x.id === rec.id)) items.push(rec as never);
    }),
    mockDeselect: vi.fn(),
    mockWarningToast: vi.fn(),
    mockConfirmDelete: vi.fn(),
  };
});

let _editable = true;
let _reviewWorkspace = false;
const _lockedIds = new Set<string>();

vi.mock("$lib/state/data.svelte", () => ({
  data: {
    annotations: {
      get items() {
        return items;
      },
      delete: mockDelete,
      restore: mockRestore,
    },
  },
}));

vi.mock("$lib/state/selection.svelte", () => ({
  selection: {
    selectedAnnotationIds: new Set<string>(),
    selectedGroupIds: new Set<string>(),
    hasSelection: () => false,
    deselect: mockDeselect,
  },
}));

vi.mock("$lib/state/editor.svelte", () => ({ isEditable: () => _editable }));

vi.mock("$lib/state/viewport.svelte", () => ({
  viewport: {
    get isReviewWorkspace() {
      return _reviewWorkspace;
    },
  },
}));

vi.mock("$lib/state/annotation.svelte", () => ({
  annotation: {
    isLocked: (a: { id: string }) => _lockedIds.has(a.id),
    isHidden: () => false,
  },
}));

vi.mock("$lib/components/ui/Toast/index.svelte", () => ({
  showToast: { warning: mockWarningToast },
}));

vi.mock("$lib/components/App/ConfirmDialog/confirm-delete", () => ({
  showConfirmDeleteAnnotationsDialog: mockConfirmDelete,
}));

// Import after mocks.
import type { ICommandAction } from "$idah/v2/types";
import { register } from "$lib/commands/selection/delete";
import {
  annotationsWithRemovedTool,
  deletableRemovedToolIds,
  deleteAnnotationsByIds,
  hasRemovedTool,
} from "./removed-tool";

// ─── Fixtures ──────────────────────────────────────────────────────────────

const CONFIG: IConfig = {
  "idah-video:bounding-box": {
    values: [{ id: "car", label: "Car", color: null, text_color: null }],
    properties: [],
  },
  "idah-video:polygon": { values: [], properties: [] },
  "entry:root": { values: [], properties: [] },
  "idah-video:frame": { values: [], properties: [] },
};

interface TestAnn {
  id: string;
  shape_type: string;
  category?: string;
  deleted_at?: unknown;
}

function ann(id: string, shape_type: string, extra: Partial<TestAnn> = {}): TestAnn {
  return { id, shape_type, category: "car", ...extra };
}

// ─── The rule ──────────────────────────────────────────────────────────────

describe("annotationsWithRemovedTool", () => {
  it("finds drawn shapes whose tool was removed", () => {
    const config: IConfig = { "idah-video:polygon": CONFIG["idah-video:polygon"] };
    const found = annotationsWithRemovedTool(config, [
      ann("a", "idah-video:bounding-box"),
      ann("b", "idah-video:polygon"),
    ]);
    expect(found.map((a) => a.id)).toEqual(["a"]);
  });

  it("finds tags whose tool was removed", () => {
    const config: IConfig = { "idah-video:bounding-box": CONFIG["idah-video:bounding-box"] };
    const found = annotationsWithRemovedTool(config, [ann("a", "entry:root"), ann("b", "idah-video:frame")]);
    expect(found.map((a) => a.id)).toEqual(["a", "b"]);
  });

  it("ignores a still-configured tool whose category was removed", () => {
    const list = [ann("a", "idah-video:bounding-box", { category: "no-longer-configured" })];
    expect(annotationsWithRemovedTool(CONFIG, list)).toEqual([]);
  });

  it("ignores deleted annotations", () => {
    const list = [ann("a", "idah-video:polygon", { deleted_at: "2026-01-01T00:00:00Z" })];
    expect(annotationsWithRemovedTool(CONFIG, list)).toEqual([]);
  });

  it("hasRemovedTool ignores empty or missing shape types", () => {
    expect(hasRemovedTool(CONFIG, "")).toBe(false);
    expect(hasRemovedTool(CONFIG, undefined)).toBe(false);
  });
});

// ─── Deletable ids ─────────────────────────────────────────────────────────

describe("deletableRemovedToolIds", () => {
  it("never includes a locked annotation", () => {
    const config: IConfig = { "idah-video:polygon": CONFIG["idah-video:polygon"] };
    const list = [ann("a", "idah-video:bounding-box"), ann("b", "idah-video:bounding-box")];
    const ids = deletableRemovedToolIds(config, list, (a) => a.id === "b");
    expect(ids).toEqual(["a"]);
  });
});

// ─── Delete path ───────────────────────────────────────────────────────────

interface RegisteredCommandOpts {
  name: string;
  callback: (opts?: Record<string, unknown>) => ICommandAction;
}

/** A driver whose `command.call` runs the registered callback and records actions. */
function createDriver() {
  let registered: RegisteredCommandOpts | undefined;
  const actions: ICommandAction[] = [];
  const calls: { name: string; opts?: Record<string, unknown> }[] = [];

  const driver = {
    command: {
      register: vi.fn((opts: RegisteredCommandOpts) => {
        registered = opts;
      }),
      call: vi.fn((name: string, opts?: Record<string, unknown>) => {
        calls.push({ name, opts });
        if (registered && registered.name === name) {
          const action = registered.callback(opts ?? {});
          actions.push(action);
          return action;
        }
        return undefined;
      }),
    },
  };

  return { driver, calls, actions };
}

describe("deleteAnnotationsByIds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    items.length = 0;
    _editable = true;
    _reviewWorkspace = false;
    _lockedIds.clear();
  });

  it("deletes the listed ids through the selection-delete command as one undoable step", async () => {
    items.push(
      { id: "a", shape_type: "idah-video:polygon" },
      { id: "b", shape_type: "idah-video:polygon" },
      { id: "c", shape_type: "idah-video:polygon" },
    );

    const ctx = createDriver();
    register(ctx.driver as never);

    deleteAnnotationsByIds(ctx.driver as never, ["a", "b", "c"]);

    // Exactly one command invocation, never the delete-all command.
    expect(ctx.calls).toHaveLength(1);
    expect(ctx.calls[0].name).toBe("idah-video:selection.delete");
    expect(ctx.calls[0].opts).toMatchObject({ skipConfirm: true, ids: ["a", "b", "c"] });
    expect(ctx.calls.some((c) => c.name.includes("delete-all"))).toBe(false);

    // One action → one undo step that restores every row.
    expect(ctx.actions).toHaveLength(1);
    const action = ctx.actions[0];
    await action.do();
    expect(items).toHaveLength(0);
    await action.undo?.();
    expect(items.map((i) => i.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("does nothing for an empty id list", () => {
    const ctx = createDriver();
    register(ctx.driver as never);
    deleteAnnotationsByIds(ctx.driver as never, []);
    expect(ctx.calls).toHaveLength(0);
  });
});

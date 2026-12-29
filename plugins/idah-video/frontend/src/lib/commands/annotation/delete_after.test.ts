import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ICommandAction, IIdahDriverV2 } from "$idah/v2/types";
import type { AnnotationItem } from "$lib/state/data.svelte";
import { getAnnotationGroupId, NON_DRAWABLE_SHAPE_TYPES, VIDEO_BOUNDING_BOX, VIDEO_FRAME, VIDEO_POLYGON, type IVideoFrameSelection } from "$lib/types";
import { CommandManagerV2 } from "../../../routes/mock/command-manager";

const { items, update, remove, restore, confirm, warning } = vi.hoisted(() => {
  const items: AnnotationItem[] = [];
  return {
    items,
    update: vi.fn(async (record: AnnotationItem) => {
      items[items.findIndex((item) => item.id === record.id)] = record;
    }),
    remove: vi.fn(async (id: string) => {
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items.splice(index, 1);
    }),
    restore: vi.fn(async (record: AnnotationItem) => {
      if (!items.some((item) => item.id === record.id)) items.push(record);
      return record;
    }),
    confirm: vi.fn(),
    warning: vi.fn(),
  };
});

const selectedAnnotations = new Set<string>();
const selectedGroups = new Set<string>();
const locked = new Set<string>();
let editable = true;
let reviewing = false;
let playhead = 14;

vi.mock("$lib/state/data.svelte", () => ({ data: { annotations: { items, update, delete: remove, restore } } }));
vi.mock("$lib/state/selection.svelte", () => ({ selection: {
  get selectedAnnotationIds() { return selectedAnnotations; },
  get selectedGroupIds() { return selectedGroups; },
  get selectedTrackIds() {
    const tracks = new Set(selectedGroups);
    for (const item of items) {
      if (selectedAnnotations.has(item.id) && !NON_DRAWABLE_SHAPE_TYPES.has(item.shape_type)) tracks.add(getAnnotationGroupId(item));
    }
    return tracks;
  },
  toggleGroup: (id: string) => selectedGroups.delete(id),
} }));
vi.mock("$lib/state/editor.svelte", () => ({ isEditable: () => editable }));
vi.mock("$lib/state/viewport.svelte", () => ({ viewport: {
  get isReviewWorkspace() { return reviewing; },
  video: { currentFrame: { get value() { return playhead; } } },
} }));
vi.mock("$lib/state/annotation.svelte", () => ({ annotation: {
  isLocked: (record: AnnotationItem) => locked.has(record.id) || locked.has(record.metadata?.group_id as string),
} }));
vi.mock("$lib/components/ui/Toast/index.svelte", () => ({ showToast: { warning } }));
vi.mock("$lib/components/App/ConfirmDialog/confirm-delete", () => ({ showConfirmDeleteAnnotationsDialog: confirm }));
vi.mock("..", () => ({ noopAction: (command: object) => ({ command, do() {}, isCombinable: () => false }) }));

import { register } from "./delete_after";

function segment(id: string, start: number, end: number, group?: string, type = VIDEO_BOUNDING_BOX): AnnotationItem {
  return {
    id, shape_type: type, category: "vehicle", properties: { color: "blue" },
    ...(group ? { metadata: { group_id: group, id, createdAt: new Date(0), updatedAt: new Date(0) } } : {}),
    shape_args: {
      start, end,
      frames: [
        { frame: start, angle: 0, points: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        { frame: end, angle: 0.9, points: [[0.9, 0], [1.9, 0], [1.9, 1], [0.9, 1]] },
      ],
    },
  };
}

function setup() {
  const registerCommand = vi.fn();
  let action: ICommandAction;
  const driver = { command: { register: registerCommand, call: vi.fn((_name, props) => {
    action = registerCommand.mock.calls[0][0].callback(props);
  }) } } as unknown as IIdahDriverV2;
  register(driver);
  const { callback, activeWhen, shortcut } = registerCommand.mock.calls[0][0];
  return { callback, activeWhen, shortcut, get action() { return action; } };
}

function find(id: string) { return items.find((item) => item.id === id); }

describe("annotation.delete-after", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    items.length = 0;
    selectedAnnotations.clear();
    selectedGroups.clear();
    locked.clear();
    editable = true;
    reviewing = false;
    playhead = 14;
  });

  it("truncates the overlapping segment, removes all later segments, and undoes/redoes the track in one action", async () => {
    const originals = [segment("a", 0, 9, "track"), segment("b", 10, 19, "track"),
      segment("c", 20, 29, "track"), segment("d", 30, 39, "track"), segment("other", 20, 40)];
    items.push(...originals);
    selectedAnnotations.add("b");
    selectedGroups.add("track"); // Dedup the same track selected in two ways.
    const ctx = setup();
    expect(ctx.shortcut).toBe("Shift+Backspace");
    expect(ctx.activeWhen()).toBe(true);
    expect(ctx.callback().undo).toBeUndefined();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      count: 1,
      title: "Set frame 15 as the last frame?",
      description: "The selected track will end at frame 15. All its annotations after this frame will be deleted.",
    }));
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    // Changing the playhead and selection while the prompt is open must not change the cutoff or tracks.
    playhead = 35;
    selectedAnnotations.clear();
    selectedGroups.clear();
    selectedAnnotations.add("other");
    confirm.mock.calls[0][0].onConfirm();
    const action = ctx.action;
    await action.do();
    expect(find("a")).toEqual(originals[0]);
    expect(find("b")?.shape_args).toMatchObject({ start: 10, end: 14 });
    const frames = find("b")?.shape_args.frames as { frame: number; angle: number; points: number[][] }[];
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual((originals[1].shape_args.frames as unknown[])[0]);
    expect(frames[1].frame).toBe(14);
    expect(frames[1].angle).toBeCloseTo(0.4);
    expect(frames[1].points[0][0]).toBeCloseTo(0.4);
    expect(frames[1].points[1][0]).toBeCloseTo(1.4);
    expect(find("b")?.properties).toEqual(originals[1].properties);
    expect(find("b")?.metadata).toEqual(originals[1].metadata);
    expect(find("c")).toBeUndefined();
    expect(find("d")).toBeUndefined();
    expect(find("other")).toEqual(originals[4]);

    await action.undo!();
    expect(items.slice().sort((a, b) => a.id.localeCompare(b.id))).toEqual(originals);
    await action.do();
    expect(find("b")?.shape_args.end).toBe(14);
    expect(find("c")).toBeUndefined();
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("uses the clicked frame for multiple selected tracks, including across gaps", async () => {
    items.push(segment("a", 0, 9, "g1"), segment("b", 20, 29, "g1"),
      segment("c", 12, 20, "g2", VIDEO_POLYGON), segment("d", 25, 30, "g2"));
    selectedGroups.add("g1");
    selectedAnnotations.add("c");
    playhead = 3;
    const ctx = setup();
    ctx.callback({ frame: 14 });
    expect(confirm.mock.calls[0][0].count).toBe(2);
    confirm.mock.calls[0][0].onConfirm();
    await ctx.action.do();
    expect(find("a")?.shape_args.end).toBe(9);
    expect(find("b")).toBeUndefined();
    expect(find("c")?.shape_args.end).toBe(14);
    expect(find("d")).toBeUndefined();
  });

  it("includes a segment created by an earlier queued split and restores the post-split state on undo", async () => {
    items.push(segment("original", 0, 39, "track"));
    selectedAnnotations.add("original");
    const ctx = setup();
    ctx.callback({ frame: 14 });
    confirm.mock.calls[0][0].onConfirm();

    // The command callback runs before the command manager's serial queue drains.
    const left = segment("original", 0, 19, "track");
    const right = segment("created-by-split", 20, 39, "track");
    items.splice(0, items.length, left, right);

    await ctx.action.do();
    expect(find("original")?.shape_args.end).toBe(14);
    expect(find("created-by-split")).toBeUndefined();
    await ctx.action.undo!();
    expect(items).toEqual([left, right]);
    await ctx.action.do();
    expect(find("created-by-split")).toBeUndefined();
  });

  it("retains the confirmed track when a split temporarily leaves no segment after the cutoff", async () => {
    items.push(segment("original", 0, 39, "track"));
    selectedGroups.add("track");
    const ctx = setup();
    ctx.callback({ frame: 14 });

    // The split updated its left segment before the confirmation, but its
    // right segment will be inserted before this queued action executes.
    const left = segment("original", 0, 10, "track");
    items.splice(0, items.length, left);
    confirm.mock.calls[0][0].onConfirm();
    const right = segment("right", 11, 39, "track");
    items.push(right);

    await ctx.action.do();
    expect(find("original")).toEqual(left);
    expect(find("right")?.shape_args.end).toBe(14);
    await ctx.action.undo!();
    expect(items).toEqual([left, right]);
  });

  it("rejects blocked redo without discarding the original plan", async () => {
    const original = segment("a", 0, 30, "track");
    items.push(original);
    selectedGroups.add("track");
    const ctx = setup();
    ctx.callback({ frame: 14 });
    confirm.mock.calls[0][0].onConfirm();
    await ctx.action.do();
    await ctx.action.undo!();

    locked.add("track");
    await expect(ctx.action.do()).rejects.toThrow();
    expect(items).toEqual([original]);
    locked.clear();
    editable = false;
    await expect(ctx.action.do()).rejects.toThrow();
    expect(items).toEqual([original]);
    editable = true;
    playhead = 25;
    await ctx.action.do();
    expect(find("a")?.shape_args.end).toBe(14);
  });

  it("keeps a blocked redo available through the mock command manager", async () => {
    items.push(segment("a", 0, 30, "track"));
    selectedGroups.add("track");
    const manager = new CommandManagerV2();
    register({ command: manager } as unknown as IIdahDriverV2);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      manager.call("idah-video:annotation.delete-after");
      confirm.mock.calls[0][0].onConfirm();
      await settle();
      expect(find("a")?.shape_args.end).toBe(14);
      manager.undo();
      await settle();
      locked.add("track");
      manager.redo();
      await settle();
      expect(manager.canRedo()).toBe(true);
      expect(find("a")?.shape_args.end).toBe(30);
      locked.clear();
      manager.redo();
      await settle();
      expect(manager.canRedo()).toBe(false);
      expect(find("a")?.shape_args.end).toBe(14);
    } finally {
      log.mockRestore();
    }
  });

  it("keeps the exact first keyframe when ending a track there", async () => {
    const original = segment("a", 10, 20);
    items.push(original);
    selectedAnnotations.add("a");
    const ctx = setup();
    ctx.callback({ frame: 10 });
    confirm.mock.calls[0][0].onConfirm();
    await ctx.action.do();
    expect(find("a")?.shape_args).toEqual({ start: 10, end: 10, frames: [(original.shape_args.frames as unknown[])[0]] });
  });

  it("keeps existing keyframes through an exact intermediate cutoff", async () => {
    const original = segment("a", 0, 30);
    const frames = original.shape_args.frames as IVideoFrameSelection[];
    const middle = { frame: 15, angle: 0.5, points: frames[0].points };
    frames.splice(1, 0, middle);
    items.push(original);
    selectedAnnotations.add("a");
    const ctx = setup();
    ctx.callback({ frame: 15 });
    confirm.mock.calls[0][0].onConfirm();
    await ctx.action.do();
    expect(find("a")?.shape_args).toEqual({ start: 0, end: 15, frames: [frames[0], middle] });
    await ctx.action.undo!();
    expect(find("a")).toEqual(original);
  });

  it("removes a group selection when the cutoff precedes all of its annotations", async () => {
    items.push(segment("a", 10, 20, "track"), segment("b", 25, 30, "track"));
    selectedGroups.add("track");
    const ctx = setup();
    ctx.callback({ frame: 5 });
    confirm.mock.calls[0][0].onConfirm();
    await ctx.action.do();
    expect(items).toHaveLength(0);
    expect(selectedGroups.has("track")).toBe(false);
    await ctx.action.undo!();
    expect(items).toHaveLength(2);
  });

  it("rolls back earlier changes if a later deletion fails", async () => {
    const originals = [segment("a", 0, 20, "track"), segment("b", 25, 30, "track")];
    items.push(...originals);
    selectedGroups.add("track");
    remove.mockImplementationOnce(async (id) => {
      items.splice(items.findIndex((item) => item.id === id), 1);
      throw new Error("write failed");
    });
    const ctx = setup();
    ctx.callback();
    confirm.mock.calls[0][0].onConfirm();
    await expect(ctx.action.do()).rejects.toThrow("write failed");
    expect(items).toEqual(originals);
    await ctx.action.undo!();
    expect(items).toEqual(originals);
  });

  it("does nothing at or after the last frame or for non-drawable tags", () => {
    items.push(segment("a", 0, 14), segment("tag", 0, 30, undefined, VIDEO_FRAME));
    selectedAnnotations.add("a");
    selectedAnnotations.add("tag");
    const ctx = setup();
    expect(ctx.activeWhen()).toBe(false);
    expect(ctx.callback().undo).toBeUndefined();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("guards locked and read-only tracks and avoids redundant confirmation prompts", () => {
    items.push(segment("a", 0, 20, "track"), segment("b", 30, 40, "track"));
    selectedGroups.add("track");
    const ctx = setup();
    locked.add("b");
    expect(ctx.activeWhen()).toBe(false);
    ctx.callback();
    expect(confirm).not.toHaveBeenCalled();
    locked.clear();
    reviewing = true;
    ctx.callback();
    expect(confirm).not.toHaveBeenCalled();
    reviewing = false;
    editable = false;
    ctx.callback();
    expect(confirm).not.toHaveBeenCalled();
    editable = true;
    ctx.callback();
    ctx.callback();
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mock.calls[0][0].onCancel();
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    ctx.callback();
    expect(confirm).toHaveBeenCalledTimes(2);
    locked.add("track");
    confirm.mock.calls[1][0].onConfirm();
    expect(ctx.action.undo).toBeUndefined();
    expect(update).not.toHaveBeenCalled();
  });

  it("adds a keyframe on the new last frame when the track is holding an earlier one", async () => {
    const held = segment("a", 0, 30);
    const only = (held.shape_args.frames as unknown[])[0];
    held.shape_args = { start: 0, end: 30, frames: [only] } as AnnotationItem["shape_args"];
    items.push(held);
    selectedAnnotations.add("a");
    const ctx = setup();
    ctx.callback({ frame: 14, trackIds: ["a"], skipConfirm: true });
    await ctx.callback({ frame: 14, trackIds: ["a"], skipConfirm: true }).do();
    expect(find("a")?.shape_args).toEqual({ start: 0, end: 14, frames: [only, { ...(only as object), frame: 14 }] });
  });

  it("words the confirmation for several tracks", () => {
    items.push(segment("a", 0, 30), segment("b", 0, 30));
    selectedAnnotations.add("a");
    selectedAnnotations.add("b");
    setup().callback();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      description: "2 selected tracks will end at frame 15. All their annotations after this frame will be deleted.",
    }));
  });
});

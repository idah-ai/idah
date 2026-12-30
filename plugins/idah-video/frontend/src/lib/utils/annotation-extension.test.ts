import { describe, expect, it } from "vitest";
import { createExtendedShape, normalizeAnnotationExtension } from "./annotation-extension";
import { getInterpolatedFrame } from "./interpolation";
import { VIDEO_BOUNDING_BOX, VIDEO_POLYGON, type IVideoFrameSelection } from "$lib/types";

const first: IVideoFrameSelection = {
  frame: 9,
  angle: 0,
  points: [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
};

describe("createExtendedShape", () => {
  it("counts the created frame in the number of frames", () => {
    const shape = createExtendedShape(first, 100, { mode: "frames", frames: 50 });
    expect(shape.start).toBe(9);
    expect(shape.end).toBe(58);
    expect(shape.frames).toEqual([first, { ...first, frame: 58 }]);
    expect(shape.frames[1].points).not.toBe(first.points);
  });

  it("lasts from frame 1 to frame 10 for a duration of 10 frames", () => {
    const shape = createExtendedShape({ ...first, frame: 0 }, 100, { mode: "frames", frames: 10 });
    expect([shape.start, shape.end]).toEqual([0, 9]);
  });

  it("defaults to no extension (a single-frame annotation)", () => {
    const shape = createExtendedShape(first, 100, normalizeAnnotationExtension(undefined));
    expect(shape.end).toBe(first.frame);
    expect(shape.frames).toEqual([first]);
  });

  it("covers only its own frame for a duration of 1 or when drawn on the last frame", () => {
    expect(createExtendedShape(first, 100, { mode: "frames", frames: 1 }).end).toBe(first.frame);
    expect(createExtendedShape(first, 10, { mode: "last", frames: 50 }).frames).toEqual([first]);
  });

  it("caps numeric extension and last-frame mode at the last valid frame", () => {
    expect(createExtendedShape(first, 20, { mode: "frames", frames: 50 }).end).toBe(19);
    expect(createExtendedShape(first, 20, { mode: "last", frames: 1 }).end).toBe(19);
  });

  it("stores only two endpoint keyframes even for a very long video", () => {
    const shape = createExtendedShape(first, 1_000_000, { mode: "last", frames: 1 });
    expect(shape.end).toBe(999_999);
    expect(shape.frames.map((keyframe) => keyframe.frame)).toEqual([first.frame, 999_999]);
  });

  it.each([VIDEO_BOUNDING_BOX, VIDEO_POLYGON])("interpolates %s throughout the extended range", (type) => {
    const shape = createExtendedShape(first, 100, { mode: "frames", frames: 50 });
    const middle = getInterpolatedFrame(shape, 34, true, type);
    expect(middle?.points?.length).toBeGreaterThan(0);
    expect(getInterpolatedFrame(shape, 58, true, type)?.points).toEqual(first.points);
    expect(getInterpolatedFrame(shape, 59, true, type)).toBeUndefined();
  });
});

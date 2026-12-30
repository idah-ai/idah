import { afterEach, describe, expect, it } from "vitest";
import { buildKeyframeEdit } from "./_keyframe_edit";
import { followTemporaryEnd, temporaryKeyframes } from "$lib/state/temporary-keyframes.svelte";
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

const A: [number, number][] = [
  [0, 0],
  [1, 1],
];
const B: [number, number][] = [
  [2, 2],
  [3, 3],
];
const C: [number, number][] = [
  [5, 5],
  [6, 6],
];

function kf(frame: number, points: [number, number][], angle = 0): IVideoFrameSelection {
  return { frame, angle, points };
}

function shape(frames: IVideoFrameSelection[]): IVideoAnnotationShape {
  return { start: frames[0].frame, end: frames[frames.length - 1].frame, frames };
}

const record = (frames: IVideoFrameSelection[]) => ({ id: "a", shape_args: shape(frames) });

afterEach(() => temporaryKeyframes.clear());

describe("buildKeyframeEdit with a temporary end keyframe", () => {
  it("moves the temporary keyframe with an earlier edit, rotation included", () => {
    const { frames } = buildKeyframeEdit(shape([kf(0, A), kf(99, A)]), kf(24, B, 30), 99);
    expect(frames).toEqual([kf(0, A), kf(24, B, 30), kf(99, B, 30)]);
  });

  it("follows the latest keyframe on the timeline, not the last one edited", () => {
    const { frames } = buildKeyframeEdit(shape([kf(0, A), kf(74, B), kf(99, B)]), kf(24, C), 99);
    expect(frames).toEqual([kf(0, A), kf(24, C), kf(74, B), kf(99, B)]);
  });

  it("moves with a first-frame edit when there is no other keyframe", () => {
    const { frames } = buildKeyframeEdit(shape([kf(0, A), kf(99, A)]), kf(0, B), 99);
    expect(frames).toEqual([kf(0, B), kf(99, B)]);
  });

  it("keeps what was drawn on the temporary keyframe itself", () => {
    const { frames } = buildKeyframeEdit(shape([kf(0, A), kf(99, A)]), kf(99, C), 99);
    expect(frames).toEqual([kf(0, A), kf(99, C)]);
  });

  it("leaves a permanent end keyframe alone", () => {
    const { frames } = buildKeyframeEdit(shape([kf(0, A), kf(99, B)]), kf(24, C));
    expect(frames).toEqual([kf(0, A), kf(24, C), kf(99, B)]);
  });

  it("falls back to the keyframe before a deleted one", () => {
    expect(followTemporaryEnd([kf(0, A), kf(24, B), kf(99, C)], 99)).toEqual([kf(0, A), kf(24, B), kf(99, B)]);
  });
});

describe("temporaryKeyframes.frameOf", () => {
  it("is the marked last keyframe while it matches the one before it", () => {
    temporaryKeyframes.set("a", 99);
    expect(temporaryKeyframes.frameOf(record([kf(0, A), kf(99, A)]))).toBe(99);
  });

  it("is nothing once the end keyframe differs, or the track ends elsewhere", () => {
    temporaryKeyframes.set("a", 99);
    expect(temporaryKeyframes.frameOf(record([kf(0, A), kf(99, B)]))).toBeUndefined();
    expect(temporaryKeyframes.frameOf(record([kf(0, A), kf(50, A)]))).toBeUndefined();
  });

  it("is nothing without a mark, as after a reload", () => {
    expect(temporaryKeyframes.frameOf(record([kf(0, A), kf(99, A)]))).toBeUndefined();
  });
});

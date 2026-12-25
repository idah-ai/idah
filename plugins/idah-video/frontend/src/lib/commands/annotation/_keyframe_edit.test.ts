import { describe, expect, it } from "vitest";
import { buildKeyframeEdit } from "./_keyframe_edit";
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

const A: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const B: [number, number][] = [
  [2, 2],
  [3, 2],
  [3, 3],
  [2, 3],
];
const NEW: [number, number][] = [
  [5, 5],
  [6, 5],
  [6, 6],
  [5, 6],
];

function shape(frames: IVideoFrameSelection[]): IVideoAnnotationShape {
  const nums = frames.map((f) => f.frame);
  return { start: Math.min(...nums), end: Math.max(...nums), frames };
}

function kf(frame: number, points: [number, number][], angle = 0): IVideoFrameSelection {
  return { frame, angle, points };
}

describe("buildKeyframeEdit", () => {
  it("carries a flat extension tail to the new geometry so the box holds its new position", () => {
    const s = shape([kf(10, A), kf(60, A)]); // extension: duplicate endpoint
    const { frames, start, end } = buildKeyframeEdit(s, kf(20, NEW));
    expect(start).toBe(10);
    expect(end).toBe(60);
    expect(frames.map((f) => f.frame)).toEqual([10, 20, 60]);
    expect(frames[0].points).toEqual(A); // segment before the edit still interpolates from the original
    expect(frames[1].points).toEqual(NEW);
    expect(frames[2].points).toEqual(NEW); // trailing endpoint carried — no drift back
  });

  it("leaves a genuine interpolation untouched", () => {
    const s = shape([kf(1, A), kf(300, B)]);
    const { frames } = buildKeyframeEdit(s, kf(150, NEW));
    expect(frames.map((f) => f.frame)).toEqual([1, 150, 300]);
    expect(frames[0].points).toEqual(A);
    expect(frames[2].points).toEqual(B); // explicit end keyframe preserved
  });

  it("moves the whole static span when edited at its anchor frame", () => {
    const s = shape([kf(10, A), kf(60, A)]);
    const { frames } = buildKeyframeEdit(s, kf(10, NEW));
    expect(frames.map((f) => f.frame)).toEqual([10, 60]);
    expect(frames.every((f) => f.points === NEW || f.points.every((p, i) => p[0] === NEW[i][0]))).toBe(true);
  });

  it("just inserts when there is no trailing keyframe", () => {
    const s = shape([kf(10, A)]);
    const extend = buildKeyframeEdit(s, kf(40, NEW));
    expect(extend.frames.map((f) => f.frame)).toEqual([10, 40]);
    expect(extend.start).toBe(10);
    expect(extend.end).toBe(40);

    const replace = buildKeyframeEdit(s, kf(10, NEW));
    expect(replace.frames).toEqual([kf(10, NEW)]);
  });
});

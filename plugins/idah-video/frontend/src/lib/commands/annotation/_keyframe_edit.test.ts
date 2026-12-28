import { describe, expect, it } from "vitest";
import { buildKeyframeEdit } from "./_keyframe_edit";
import type { IVideoFrameSelection } from "$lib/types";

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

function kf(frame: number, points: [number, number][], angle = 0): IVideoFrameSelection {
  return { frame, angle, points };
}

describe("buildKeyframeEdit", () => {
  const extended = (frames: IVideoFrameSelection[]) => ({ start: 10, end: 60, frames });

  it("writes only the edited keyframe and keeps the track length", () => {
    const result = buildKeyframeEdit(extended([kf(10, A)]), kf(20, NEW));
    expect(result).toEqual({ start: 10, end: 60, frames: [kf(10, A), kf(20, NEW)] });
  });

  it("leaves later keyframes alone when an earlier frame is edited", () => {
    const result = buildKeyframeEdit(extended([kf(10, A), kf(50, B)]), kf(20, NEW));
    expect(result.frames).toEqual([kf(10, A), kf(20, NEW), kf(50, B)]);
  });

  it("replaces the keyframe on the same frame", () => {
    const result = buildKeyframeEdit(extended([kf(10, A)]), kf(10, NEW));
    expect(result).toEqual({ start: 10, end: 60, frames: [kf(10, NEW)] });
  });

  it("grows the track when the edit falls outside it", () => {
    const result = buildKeyframeEdit(extended([kf(10, A)]), kf(80, NEW));
    expect([result.start, result.end]).toEqual([10, 80]);
  });
});

import { describe, expect, it } from "vitest";
import type { IAnnotationRecord } from "$idah/v2/types";
import { VIDEO_BOUNDING_BOX, VIDEO_FRAME, VIDEO_POLYGON } from "$lib/types";
import type { Point } from "$lib/utils/math/point";
import { hitTestStack } from "./hit-test-stack";

const W = 1920;
const H = 1080;

/** Axis-aligned rectangle centred on (cx, cy). */
function rect(cx: number, cy: number, halfW: number, halfH = halfW): Point[] {
  return [
    [cx - halfW, cy - halfH],
    [cx + halfW, cy - halfH],
    [cx + halfW, cy + halfH],
    [cx - halfW, cy + halfH],
  ];
}

type Keyframe = { frame: number; points: Point[]; angle?: number };

function track(id: string, shape_type: string, frames: Keyframe[], range?: [number, number]): IAnnotationRecord {
  const [start, end] = range ?? [frames[0].frame, frames[frames.length - 1].frame];
  return { id, shape_type, shape_args: { start, end, frames } } as unknown as IAnnotationRecord;
}

const box = (id: string, frames: Keyframe[]) => track(id, VIDEO_BOUNDING_BOX, frames);
const still = (id: string, half: number, angle = 0) => box(id, [{ frame: 0, points: rect(0.5, 0.5, half), angle }]);

describe("hitTestStack", () => {
  it("returns every box under the cursor, topmost (last created) first", () => {
    expect(hitTestStack([0.5, 0.5], [still("a", 0.4), still("b", 0.2)], 0, W, H)).toEqual(["b", "a"]);
  });

  it("leaves out boxes the cursor is not on", () => {
    expect(hitTestStack([0.2, 0.2], [still("a", 0.4), still("b", 0.2)], 0, W, H)).toEqual(["a"]);
  });

  it("follows a box as it moves between keyframes", () => {
    const moving = box("moving", [
      { frame: 0, points: rect(0.2, 0.5, 0.1) },
      { frame: 10, points: rect(0.8, 0.5, 0.1) },
    ]);
    expect(hitTestStack([0.2, 0.5], [moving], 0, W, H)).toEqual(["moving"]);
    expect(hitTestStack([0.2, 0.5], [moving], 5, W, H)).toEqual([]);
    expect(hitTestStack([0.5, 0.5], [moving], 5, W, H)).toEqual(["moving"]);
  });

  it("ignores annotations outside their frame range", () => {
    const later = box("later", [{ frame: 20, points: rect(0.5, 0.5, 0.2) }]);
    expect(hitTestStack([0.5, 0.5], [later], 19, W, H)).toEqual([]);
    expect(hitTestStack([0.5, 0.5], [later], 20, W, H)).toEqual(["later"]);
  });

  it("tests a rotated box where it is drawn, not at its unrotated corners", () => {
    // Wide box turned a quarter: on screen it is tall, in pixel space.
    const turned = box("turned", [{ frame: 0, points: rect(0.5, 0.5, 0.2, 0.05), angle: Math.PI / 2 }]);
    expect(hitTestStack([0.5, 0.8], [turned], 0, W, H)).toEqual(["turned"]);
    expect(hitTestStack([0.65, 0.5], [turned], 0, W, H)).toEqual([]);
  });

  it("uses the outline of a concave polygon, not its bounds", () => {
    const uShape = track("u", VIDEO_POLYGON, [
      {
        frame: 0,
        points: [
          [0.2, 0.2],
          [0.3, 0.2],
          [0.3, 0.7],
          [0.7, 0.7],
          [0.7, 0.2],
          [0.8, 0.2],
          [0.8, 0.8],
          [0.2, 0.8],
        ],
      },
    ]);
    expect(hitTestStack([0.5, 0.5], [uShape, still("b", 0.1)], 0, W, H)).toEqual(["b"]);
    expect(hitTestStack([0.25, 0.5], [uShape], 0, W, H)).toEqual(["u"]);
  });

  it("skips shapes that are not drawn, and records without geometry", () => {
    const frameTag = track("tag", VIDEO_FRAME, [
      { frame: 0, points: rect(0.5, 0.5, 0.4) },
      { frame: 10, points: rect(0.5, 0.5, 0.4) },
    ]);
    const empty = track("empty", VIDEO_BOUNDING_BOX, [], [0, 10]);
    expect(hitTestStack([0.5, 0.5], [frameTag, empty], 5, W, H)).toEqual([]);
  });

  it("returns nothing until the media size is known", () => {
    expect(hitTestStack([0.5, 0.5], [still("a", 0.4)], 0, 0, H)).toEqual([]);
    expect(hitTestStack([0.5, 0.5], [still("a", 0.4)], 0, W, 0)).toEqual([]);
  });
});

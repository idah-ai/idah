import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

/** `frames` is the total duration, counting the frame the annotation is created on. */
export type AnnotationExtension = {
  mode: "frames" | "last";
  frames: number;
};

export function normalizeAnnotationExtension(value: unknown): AnnotationExtension {
  const saved = value && typeof value === "object" ? (value as Partial<AnnotationExtension>) : {};
  return {
    mode: saved.mode === "last" ? "last" : "frames",
    frames:
      typeof saved.frames === "number" && Number.isSafeInteger(saved.frames) && saved.frames >= 1 ? saved.frames : 1,
  };
}

/** Store only the endpoint keyframes so the existing interpolation renders the extended range. */
export function createExtendedShape(
  first: IVideoFrameSelection,
  totalFrames: number,
  extension: AnnotationExtension,
): IVideoAnnotationShape {
  const start = first.frame;
  const requestedEnd = extension.mode === "last" ? totalFrames - 1 : start + extension.frames - 1;
  const end = Math.max(start, Math.min(requestedEnd, totalFrames - 1));
  const frames = [first];

  if (end > start) {
    frames.push({ ...first, frame: end, points: first.points.map(([x, y]) => [x, y]) });
  }

  return { start, end, frames };
}

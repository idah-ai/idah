// Shared by keyframe.add, selection.batch-move and the viewport's optimistic
// update. An edit writes only the keyframe on its own frame; the track keeps its
// range and only grows when the edit falls outside it.
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

export function buildKeyframeEdit(
  shape: IVideoAnnotationShape,
  selection: IVideoFrameSelection,
): { frames: IVideoFrameSelection[]; start: number; end: number } {
  const frames = [...(shape.frames ?? []).filter((f) => f.frame !== selection.frame), selection].sort(
    (a, b) => a.frame - b.frame,
  );

  const start = Math.min(shape.start ?? selection.frame, frames[0].frame);
  const end = Math.max(shape.end ?? selection.frame, frames[frames.length - 1].frame);
  return { frames, start, end };
}

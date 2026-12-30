// Shared by keyframe.add, selection.batch-move and the viewport's optimistic
// update. An edit writes the keyframe on its own frame, and a temporary end
// keyframe after it takes the geometry of the keyframe before it.
import { followTemporaryEnd } from "$lib/state/temporary-keyframes.svelte";
import type { IVideoAnnotationShape, IVideoFrameSelection } from "$lib/types";

export function buildKeyframeEdit(
  shape: IVideoAnnotationShape,
  selection: IVideoFrameSelection,
  temporaryFrame?: number,
): { frames: IVideoFrameSelection[]; start: number; end: number } {
  let frames = [...(shape.frames ?? []).filter((f) => f.frame !== selection.frame), selection].sort(
    (a, b) => a.frame - b.frame,
  );
  // Editing the temporary keyframe itself keeps what was drawn on it.
  if (temporaryFrame !== undefined && selection.frame < temporaryFrame) {
    frames = followTemporaryEnd(frames, temporaryFrame);
  }

  const start = frames[0].frame;
  const end = frames[frames.length - 1].frame;
  return { frames, start, end };
}

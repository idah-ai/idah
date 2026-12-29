// ---------------------------------------------------------------------------
// cancel_placement.test.ts — Escape cancels an armed placement ghost
// ---------------------------------------------------------------------------
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockPlacement = vi.hoisted(() => ({
  isActive: false,
  cancel: vi.fn(),
}));

vi.mock("$lib/state/placement.svelte", () => ({ placement: mockPlacement }));

import { register } from "./cancel_placement";
import { DEFAULT_MODE } from "$lib/types";
import type { IIdahDriverV2 } from "$idah/v2/types";

interface Registered {
  name: string;
  modes: string[];
  shortcut: string | null;
  callback: () => {
    do(): void;
    undo?: () => void;
  };
  activeWhen?: () => boolean;
}

function registerCommand(): Registered {
  let captured: Registered | undefined;
  const driver = {
    command: {
      register(opts: Registered) {
        captured = opts;
      },
    },
  };
  register(driver as unknown as IIdahDriverV2);
  return captured!;
}

beforeEach(() => {
  mockPlacement.isActive = false;
  mockPlacement.cancel.mockReset();
});

describe("idah-image:selection.cancel-placement", () => {
  it("is bound to Escape in editor mode", () => {
    const opts = registerCommand();
    expect(opts.name).toBe("idah-image:selection.cancel-placement");
    expect(opts.shortcut).toBe("Escape");
    expect(opts.modes).toEqual([DEFAULT_MODE]);
  });

  it("is only active while a placement ghost is armed", () => {
    const opts = registerCommand();
    expect(opts.activeWhen!()).toBe(false);

    mockPlacement.isActive = true;
    expect(opts.activeWhen!()).toBe(true);
  });

  it("cancels the placement when run", () => {
    const opts = registerCommand();
    opts.callback().do();
    expect(mockPlacement.cancel).toHaveBeenCalledTimes(1);
  });

  it("is not undoable (must not pollute the undo stack)", () => {
    const opts = registerCommand();
    expect(opts.callback().undo).toBeUndefined();
  });
});

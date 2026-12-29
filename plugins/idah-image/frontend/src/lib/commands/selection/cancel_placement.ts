// ---------------------------------------------------------------------------
// idah-image:selection.cancel-placement — Leave the placement ghost (Escape)
//
// While a copied selection is attached to the pointer, Escape cancels the
// placement without creating anything. The clipboard is kept, so Ctrl+C can
// re-arm it. `activeWhen` makes this command win the Escape key over the core
// `core:mode.exit` command (same pattern as coverage-mask/exit).
//
// The action has no undo(), so the command manager does not push it onto the
// undo stack — cancelling a preview is not an undoable edit.
// ---------------------------------------------------------------------------
import type { IIdahDriverV2 } from "$idah/v2/types";
import { placement } from "$lib/state/placement.svelte";
import { DEFAULT_MODE } from "$lib/types";

export const command = {
  name: "idah-image:selection.cancel-placement",
  group: "Selection",
  modes: [DEFAULT_MODE] as string[],
  shortcut: "Escape" as string | null,
  shortDescription: "Cancel placement",
  longDescription: "Cancel the copy placement ghost. The clipboard is kept.",
};

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    group: command.group,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: () => ({
      command: { ...command },
      do() {
        placement.cancel();
      },
      isCombinable() {
        return false;
      },
      combine(p: never) {
        return p;
      },
    }),
    activeWhen: () => placement.isActive,
  });
}

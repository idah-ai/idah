// ---------------------------------------------------------------------------
// idah-video:annotation.update-group-category — Update category for all annotations in a group
// Undoable: restores previous categories.
//
// Usage:
//   driver.command.call("idah-video:annotation.update-group-category", {
//     groupId: "...",
//     categoryIdToBeUpdate: "new-category-id"
//   });
// ---------------------------------------------------------------------------
import { data } from "$lib/state/data.svelte";
import type { IIdahDriverV2 } from "$idah/v2/types";
import type { AnnotationItem } from "$lib/state/data.svelte";
import { noopAction } from "..";
import { isEditable } from "$lib/state/editor.svelte";
import { getDriver } from "$lib/state/driver.svelte";
import { cleanProperties } from "$lib/utils/clean-properties";

export const command = {
  name: "idah-video:annotation.update-group-category",
  group: "Annotation",
  modes: [] as string[],
  shortcut: null,
  shortDescription: "Update group category",
  longDescription: null,
};

export interface UpdateGroupCategoryProps {
  groupId: string;
  categoryIdToBeUpdate: string;
}

export function register(driver: IIdahDriverV2): void {
  driver.command.register({
    name: command.name,
    modes: command.modes,
    shortcut: command.shortcut,
    shortDescription: command.shortDescription,
    longDescription: command.longDescription,
    callback: (opts?: Record<string, unknown>) => {
      if (!isEditable()) return noopAction(command);

      const props = opts as unknown as UpdateGroupCategoryProps | undefined;
      if (!props || !data.annotations) return noopAction(command);

      // Find all annotations in this group by checking metadata.group_id (with id fallback)
      const allItems = data.annotations.items;
      const groupAnnotations = allItems.filter((ann) => ((ann as any).metadata?.group_id ?? ann.id) === props.groupId);

      if (groupAnnotations.length === 0) return noopAction(command);

      // Snapshot old values
      const snapshots: Array<{
        annotation: AnnotationItem;
        oldCategory?: string;
        oldProperties?: Record<string, unknown>;
      }> = groupAnnotations.map((ann) => ({
        annotation: ann,
        oldCategory: ann.category as string | undefined,
        oldProperties: ann.properties,
      }));

      return {
        command: { ...command },
        async do() {
          for (const { annotation } of snapshots) {
            // Drop the values the new category hides or no longer defines, the
            // same cleaning the single-annotation category change does.
            const { properties } = cleanProperties(
              getDriver(),
              annotation.shape_type,
              props.categoryIdToBeUpdate,
              annotation.properties ?? {},
            );
            await data.annotations!.update({
              ...annotation,
              category: props.categoryIdToBeUpdate,
              properties,
            });
          }
        },
        async undo() {
          if (!data.annotations) return;
          for (const { annotation, oldCategory, oldProperties } of snapshots) {
            await data.annotations!.update({
              ...annotation,
              ...(oldCategory ? { category: oldCategory } : {}),
              ...(oldProperties ? { properties: oldProperties } : {}),
            });
          }
        },
        isCombinable() {
          return false;
        },
        combine(p) {
          return p;
        },
      };
    },
    group: command.group,
  });
}

<script lang="ts">
  import { PlusIcon, WorkflowIcon } from "@lucide/svelte";
  import { SvelteSet } from "svelte/reactivity";

  import ResponseBlock from "@/components/app/blocks/response-block.svelte";
  import {
    CategoryTreeNode,
    type ICategoryTreeNode,
  } from "@/components/app/datasets/labels/categories/category-tree-node.svelte";
  import Button from "@/components/ui/button/button.svelte";

  import { getLabelConfigController } from "@/components/app/datasets/labels/label-config-controller.svelte";
  import { humanize } from "@/utils/string";

  import type { IConfigValue } from "@/plugin/v2/types";

  // Per-instance category order map, shared from the editor's controller via
  // context (replaces the former module-global).  Same object identity, so the
  // in-place reads/writes below are unchanged.
  const categoryOrderMap = getLabelConfigController().categoryOrderMap;

  // Props
  interface Props {
    values: IConfigValue[];
    onAddCategory: (nodeId?: string) => void;
    onEditCategoryId: (oldId: string, newId: string) => void;
    onEditCategory: (editedCategory: IConfigValue) => void;
    onRemoveCategory: (categoryId: string) => void;
    onChangeSelectableCategory: (editedCategory: IConfigValue, selectable: boolean) => void;
    onReorderCategory: (draggedId: string, targetId: string, position: "before" | "after") => void;
    /** Render the tree without any editing affordances. */
    readonly?: boolean;
  }
  let {
    values,
    onAddCategory,
    onEditCategoryId,
    onEditCategory,
    onRemoveCategory,
    onChangeSelectableCategory,
    onReorderCategory,
    readonly = false,
  }: Props = $props();

  /** IDs of nodes the user has collapsed.  All nodes start expanded.
   *  Stored separately from tree nodes so that expand/collapse doesn't
   *  break the $derived reactivity chain on treeItems. */
  let collapsedIds = new SvelteSet<string>();

  /** Drag-and-drop reorder state, owned here and shared with every tree node
   *  via the `drag` controller below.  Only one drag happens at a time. */
  let dragState = $state<{
    draggedId: string | null;
    dragOverId: string | null;
    dropPosition: "before" | "after" | null;
  }>({ draggedId: null, dragOverId: null, dropPosition: null });

  function parentOf(id: string): string {
    return id.includes("/") ? id.split("/").slice(0, -1).join("/") : "";
  }

  const drag = {
    get draggedId() {
      return dragState.draggedId;
    },
    get dragOverId() {
      return dragState.dragOverId;
    },
    get dropPosition() {
      return dragState.dropPosition;
    },
    start(id: string) {
      dragState.draggedId = id;
    },
    over(e: DragEvent, targetId: string) {
      const dragged = dragState.draggedId;
      if (!dragged || dragged === targetId) return;
      if (parentOf(dragged) !== parentOf(targetId)) return; // siblings only
      e.preventDefault();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      dragState.dragOverId = targetId;
      dragState.dropPosition = e.clientY > rect.top + rect.height / 2 ? "after" : "before";
    },
    leave() {
      dragState.dragOverId = null;
      dragState.dropPosition = null;
    },
    end() {
      dragState.draggedId = null;
      dragState.dragOverId = null;
      dragState.dropPosition = null;
    },
    drop(e: DragEvent, targetId: string) {
      e.preventDefault();
      const dragged = dragState.draggedId;
      const pos = dragState.dropPosition;
      if (dragged && pos && dragged !== targetId && parentOf(dragged) === parentOf(targetId)) {
        onReorderCategory(dragged, targetId, pos);
      }
      drag.end();
    },
  };

  // Functions
  function constructCategoryTree(values: IConfigValue[]) {
    type TreeNode = ICategoryTreeNode;

    const root: TreeNode[] = [];
    const nodeMap: Record<string, TreeNode> = {};

    // Seed the persistent order map from array positions ONLY for leaf
    // entries that don't already have a position.  This preserves existing
    // positions across deletions (deleting "language/english/e" won't
    // shift "language/english/n" from its original spot).
    values.forEach((value, index) => {
      if (!(value.id in categoryOrderMap)) {
        categoryOrderMap[value.id] = index;
      }
    });

    const usedIndices: Record<number, boolean> = {};
    for (const v of Object.values(categoryOrderMap)) {
      usedIndices[v] = true;
    }
    function nextAvailableIndex(): number {
      let i = 0;
      while (usedIndices[i]) i++;
      usedIndices[i] = true;
      return i;
    }

    // Collect all leaf ids currently present
    const currentLeafIds: Record<string, boolean> = {};
    for (const v of values) {
      currentLeafIds[v.id] = true;
    }

    values.forEach((value) => {
      const parts = value.id.split("/");

      let currentChildren = root;
      let currentPath = "";

      parts.forEach((part, index) => {
        currentPath = currentPath ? `${currentPath}/${part}` : part;

        const parent = currentPath.includes("/") ? currentPath.split("/").slice(0, -1).join("/") : null;

        let existingNode = nodeMap[currentPath];

        if (!existingNode) {
          const isLeaf = index === parts.length - 1;

          // Leaf: use persisted order or assign new one at end.
          // Intermediate: set to 0 initially, will be corrected by
          // assignParentOrders to match first child.
          let order: number;
          if (isLeaf) {
            order = categoryOrderMap[currentPath] ?? nextAvailableIndex();
            categoryOrderMap[currentPath] = order;
          } else {
            order = 0;
          }

          existingNode = {
            id: currentPath,
            label: isLeaf ? value.label : humanize(part),
            color: isLeaf ? value.color : null,
            text_color: isLeaf ? value.text_color : null,
            expanded: !collapsedIds.has(currentPath),
            parent,
            children: [],
            order,
          };

          nodeMap[currentPath] = existingNode;
          currentChildren.push(existingNode);
        }

        // Actual category node — update label/color from leaf.
        // Also sync expanded state from the collapsedIds set.
        if (index === parts.length - 1) {
          existingNode.label = value.label;
          existingNode.color = value.color;
          existingNode.text_color = value.text_color;
          existingNode.expanded = !collapsedIds.has(currentPath);
        }

        currentChildren = existingNode.children;
      });
    });

    // Intermediate parent nodes: use the persisted order from the
    // orderMap to keep their position stable across child deletions
    // (e.g. "language" stays at order 1 even after "language/english/e"
    // is deleted).  On first creation, store the order based on the
    // first child so the position is established.
    function assignParentOrders(nodes: TreeNode[]) {
      for (const node of nodes) {
        if (node.children.length > 0) {
          assignParentOrders(node.children);
          // Intermediate nodes also reflect collapsed state
          node.expanded = !collapsedIds.has(node.id);
          if (node.id in categoryOrderMap) {
            node.order = categoryOrderMap[node.id];
          } else {
            node.order = node.children[0].order;
            categoryOrderMap[node.id] = node.order;
          }
        }
      }
    }
    assignParentOrders(root);

    // Sort siblings at every level by order
    function sortTree(nodes: TreeNode[]) {
      nodes.sort((a, b) => a.order - b.order);
      nodes.forEach((node) => sortTree(node.children));
    }

    sortTree(root);

    // Update the global orderMap for intermediate nodes so downstream
    // consumers (sortValuesByTreeOrder, changeSelectableCategory) see
    // consistent values.
    function syncIntermediateOrders(nodes: TreeNode[]) {
      for (const node of nodes) {
        categoryOrderMap[node.id] = node.order;
        if (node.children.length > 0) syncIntermediateOrders(node.children);
      }
    }
    syncIntermediateOrders(root);

    // Prune orderMap entries whose paths are no longer in the current
    // tree.  nodeMap contains every node created during tree construction
    // (both leaves and intermediates), so any key not in nodeMap is truly
    // stale — not an ancestor of any current leaf.
    for (const key of Object.keys(categoryOrderMap)) {
      if (!nodeMap[key] && !currentLeafIds[key]) {
        delete categoryOrderMap[key];
      }
    }

    return root;
  }

  function toggleExpand(id: string) {
    if (collapsedIds.has(id)) {
      collapsedIds.delete(id);
    } else {
      collapsedIds.add(id);
    }
  }

  function addNewCategory(): void {
    onAddCategory(undefined);
  }

  // Variables
  let treeItems = $derived(constructCategoryTree(values));
</script>

<div class="flex w-full flex-col gap-1">
  {#each treeItems as treeItem (treeItem.id)}
    {@render CategoryTreeNode({
      values,
      treeItem: treeItem,
      level: 1,
      drag,
      onToggleExpand: toggleExpand,
      onAddCategory,
      onEditCategoryId,
      onEditCategory,
      onRemoveCategory,
      onChangeSelectableCategory,
      readonly,
    })}
  {:else}
    <ResponseBlock title="No categories yet" description="Add category to get started" icon={WorkflowIcon} size="sm">
      {#snippet actions()}
        {#if !readonly}
          <Button size="sm" onclick={addNewCategory}>
            <PlusIcon />
            New Category
          </Button>
        {/if}
      {/snippet}
    </ResponseBlock>
  {/each}
</div>

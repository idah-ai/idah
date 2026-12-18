# Human-readable annotation and video group IDs

Approved feature plan for the image and video editors. [ClickUp task](https://app.clickup.com/t/9003136936/1an0rtjpxad)

An annotator and a reviewer working on the same entry should be able to refer to an object as `vehicles/car-3` and find the same object after a save, reload, or undo. The reference is local to one image or video. A reviewer discussing multiple entries needs to identify the entry as well.

## 1. Assign annotation numbers

- Use the existing annotation metadata field to store server-managed display numbers by exact category path. Keep the UUID as the annotation ID for persistence, API calls, relationships, and editor commands. The feature requires no new annotation table column.
- Number drawable objects in both editors. Entry-level and frame tags are outside the numbering scope.
- Start each entry and exact category at 1. If an entry has issued car numbers through 3, its next car is `vehicles/car-4`. Its first `vehicles/car/truck` is `vehicles/car/truck-1`.
- Allocate on the server under a per-entry database lock in the same transaction as the write. Count all previously issued assignments, including those on soft-deleted records and those retained after a category correction. Apply the same rules to ordinary and batch annotation mutations. Retrying a create with the same UUID must preserve the original assignment.
- Preserve server-managed assignments when clients update other metadata. A stale editor or a copied metadata payload must not overwrite or duplicate a reference.

## 2. Preserve references through annotation changes

| Action | Expected result |
| --- | --- |
| Edit geometry, properties, or keyframes | Keep the current reference. |
| Correct a category for the first time | Allocate the next number in the destination category. Keep the old assignment reserved for this object. |
| Return to a previously visited category | Restore the object's original number for that category. Other objects cannot claim it in the meantime. |
| Delete the highest-numbered object | Keep its assignment on the soft-deleted row. After deleting car 3, the next new car is 4. |
| Undo deletion or restore the object | Restore the UUID and its reference, even if newer objects have been created. |
| Duplicate one object within an entry | Assign the copy a fresh number. |
| Duplicate an entire entry | Preserve visible and retired assignments, category history for numbering, and group display assignments. Group membership in the copy must refer to the copied objects. Future numbering proceeds independently in each entry. |

## 3. Number video timeline groups

Store the group's display assignments in metadata alongside its existing group identity. Use a separate sequence for each entry and exact category. A group's number is independent of its members' numbers and survives removal of its founding piece.

| Action | Timeline behavior |
| --- | --- |
| Draw an unsplit object | Show its annotation reference on the track. |
| Split for the first time | Allocate a group number. The left piece retains its UUID and reference. The right piece gets a new annotation number. For example, `Car-Group-1` can contain `vehicles/car-1` and `vehicles/car-9`. |
| Undo that first split, then redo | Undo restores the original single-annotation label. Redo restores the same group number and right-piece reference. |
| Split another piece in the group | Keep the group reference and apply the same left/right annotation rule. |
| Merge eligible contiguous pieces | Keep the reference of the UUID that the existing merge command retains. Retire the absorbed pieces' references. Undo restores those pieces with their original references. |
| Deliberately merge or delete down to one piece | Keep the group label on the remaining track. |
| Correct the group's category | Allocate or restore the group's number for the destination category. Each member independently allocates or restores its own annotation number. Returning to the original category restores its group and piece references. |

## 4. Backfill and roll out

1. Coordinate live allocation and backfill at the entry level. Initialize older records before issuing new numbers in that entry so a concurrent create cannot take a historical assignment.
2. Within each entry and category, number existing drawable annotations by creation time, breaking ties by UUID. Include soft-deleted annotations. A gap among visible numbers is expected when an earlier object was deleted.
3. Reconstruct existing video groups using stored membership and available history. Check whether a single remaining piece came from a deliberate merge or deletion, an undone first split, or an object that was never split. **If legacy data cannot distinguish those cases, bring examples to the team for a decision before enabling group labels.**
4. Make the backfill restartable. Preserve assignments already issued, check for duplicate references in each scope, and enable the UI after verification.

## 5. Display references in the editors

| Surface | Display |
| --- | --- |
| Annotation list and selected-object details in both editors | Show the annotation reference so reviewers can locate an object by number. |
| Existing on-shape annotation label | Append the piece number to the existing category text, for example `Vehicles / Car-9`. Preserve the current default and the existing **Never**, **Hover**, and **Always** behavior. |
| Video timeline row | Keep the parent path above the short label. For `vehicles/car`, show `Vehicles` above `Car-1` for an unsplit object or `Car-Group-1` for a group. For a top-level category, keep the upper line empty. |
| Timeline row tooltip | Show the full reference, such as `vehicles/car-Group-1`. Rows for `road/car` and `rail/car` can both say `Car-Group-1` because the upper line identifies the parent. |
| Individual timeline segment tooltip | Show the piece's full annotation reference, such as `vehicles/car-9`. |

## 6. Verify before release

- [ ] Exercise concurrent and batched creates, retries with the same UUID, independent entry/category counters, and metadata edits from a stale client.
- [ ] Delete the highest-numbered object, create another, then restore the deleted object. Correct an object's category and change it back after another object has been created.
- [ ] Duplicate an object and an entire entry. Verify that entry copies preserve retired numbers and group membership, then diverge independently.
- [ ] Exercise first split, undo, redo, further splits, merges, group category corrections, and removal of the founding piece. Reload after committed operations and verify the displayed references.
- [ ] Run the backfill twice on representative data, including soft-deleted records and legacy one-piece tracks, and verify stable assignments during live writes.
- [ ] In both editors, locate an object by its reference and check all three canvas label settings. On video, verify the parent line, group tooltip, and individual segment tooltip with two categories sharing the same leaf name.

## Rollout command

Run the following from the dataset service before deploying the updated editors. The task includes soft-deleted records, processes each entry in a transaction, and can be rerun. New writes also initialize older records in the same entry under the allocation lock.

```sh
bundle exec rake annotation_display_numbers:backfill
```

Capture any “Review historical single-piece group” messages and review the listed entry and annotation with the team before enabling group labels. Earlier editors recorded the same update and soft-delete operations for both undo and merge. For new edits, the split command explicitly records whether the group label is active.

The stored maps are `metadata.display_numbers` and `metadata.display_group_numbers`, keyed by exact category. Each numbered group member carries the applicable group number so a timeline range can render it even when the founding piece is outside the range or deleted. `metadata.display_group_active` distinguishes an active founding piece from a first split that was undone.

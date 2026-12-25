# Dataset Service

## Purpose

The Dataset Service is the core annotation management service in IDAH. It manages the entire annotation lifecycle — projects, datasets, entries, annotations, note feeds and comments, workflow state machines, and per-entry statistics. It is the largest and most feature-rich service in the platform.

This service lives at `app/dataset/` and exposes HTTP endpoints under the `/projects`, `/datasets`, `/entries`, `/annotations`, `/note_feeds`, `/note_comments`, `/project_members`, and `/entry_stats` prefixes.

---

## Models

### Project::Record

Represents a top-level organizational unit that groups datasets and team members.

```ruby
# app/dataset/app/model/project.rb
module Project
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Projects

    field :id,                     type: String, primary: true
    field :name,                   type: String
    field :description,            type: [String, NilClass]
    field :organization_id,        type: Integer, readonly: true
    field :created_by_email,       type: String, readonly: true
    field :created_at,             type: Time, readonly: true
    field :updated_at,             type: Time, readonly: true
  end
end
```

- **`organization_id`**: `bigint` — ties the project to an organization in the IAM service. Set at creation and never updated. Used for org-owner scoping in all child records.
- **`created_by_email`**: Set from `auth_context.metadata[:email]` at creation.
- **Has many**: `project_members`, `datasets`, `entries`, `annotations`, `note_feeds`.

**Scoping** (`Project::Repository#scoped`):

| Action         | Roles                              |
|----------------|------------------------------------|
| `read`         | project_owner, annotator, reviewer |
| `update/delete`| project_owner                      |
| `create`       | org_owner / admin (handled at service layer) |

---

### Dataset::Record

A collection of entries within a project, with a specific modality, labeling configuration, and workflow configuration.

```ruby
# app/dataset/app/model/dataset.rb
module Dataset
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Datasets

    field :id,                       type: String, primary: true
    field :project_id,               type: String, readonly: true
    field :name,                     type: String
    field :labels,                   type: Array
    field :modality,                 type: String, readonly: true
    field :labeling_configuration,   type: Hash
    field :workflow_configuration,   type: Hash
    field :status,                   type: String, readonly: true
    field :progress,                 type: Float, readonly: true
    field :entries_total_count,      type: Integer, readonly: true
    field :entries_completed_count,  type: Integer, readonly: true
    field :entries_in_progress_count,type: Integer, readonly: true
    field :created_at,               type: Time, readonly: true
    field :updated_at,               type: Time, readonly: true
  end
end
```

- **`modality`**: A string like `"idah-image"`, `"idah-video"`, etc. Determines which plugin handles rendering and which stat generators are used.
- **`labeling_configuration`** (JSONB): Defines categories and properties per tool. Validated by `LabelingConfigSchema` (`app/model/labeling_config_schema.rb`), keyed by tool (`"<modality>:<shape>"`, plus the entry-level `"entry:root"`):
  - `values`: Array of category definitions (`id`, `label`, `color`, `text_color`, optional `parent`/`children`).
  - `properties`: Array of property definitions (`id`, `type`, optional `format`, `required`, `visibility`).
  - optional `order`: Display order of the tool within the label editor.
- **`workflow_configuration`** (JSONB): Controls workflow behavior. Contains:
  - `type`: The workflow class name (currently only `simple_review_annotation` is used).
  - `sample_rate`: Float between 0.0 and 1.0 — probability that an entry entering the annotate → review transition is sampled for review (default: 1.0 = always sample).
- **`entry_workflow`**: Method that returns `Workflow::SimpleReviewAnnotationWorkflow`, which is the workflow class instantiated per-entry on submit.

**Counters** (maintained via database trigger — see [Database Triggers](#database-triggers)):
- `entries_total_count`
- `entries_completed_count`
- `entries_in_progress_count`

**Statuses**: `pending`, `in_progress`, `completed`.

**Progress**: Computed as `completed_count / total_count` via `update_progress!`.

**Scoping** (`Dataset::Repository#scoped`):

| Action                | Roles                                                                                   |
|-----------------------|-----------------------------------------------------------------------------------------|
| `read`                | project_owner (all), annotator (only datasets with assigned entries), reviewer (assigned entries + unassigned entries in review step) |
| `create/update/delete`| project_owner                                                                           |

---

### Entry::Record

Individual data items within a dataset that flow through the annotation workflow.

```ruby
# app/dataset/app/model/entry.rb
module Entry
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Entries

    field :id,              type: String, primary: true
    field :project_id,      type: String, readonly: true
    field :dataset_id,      type: String, readonly: true
    field :resource,        type: String
    field :name,            type: String
    field :priority,        type: Integer
    field :wf_step,         type: String
    field :status,          type: String
    field :job_id,          type: String
    field :assigned_to_id,  type: [Integer, NilClass]
    field :submitted_by_id, type: [Integer, NilClass]
    field :reviewed_by_id,  type: [Integer, NilClass]
    field :created_at,      type: Time, readonly: true
    field :updated_at,      type: Time, readonly: true
  end
end
```

- **`resource`**: A string identifying the source file/media (e.g., a file path or URL).
- **`wf_step`**: Current workflow step — `start`, `annotate`, `review`, `done`, `error`.
- **`status`**: `pending`, `processing`, `ready`, `in_progress`, `completed`, `errored`, `processing_error`.
- **`job_id`**: Optional, links to a media-processing job. Used by the entries expo event handlers (`on_job_completed` / `on_job_errored`) to transition entries from `processing` to `ready` or `processing_error`.
- **`assigned_to_id` / `submitted_by_id` / `reviewed_by_id`**: Account IDs (bigint). These link to `ProjectMember::Repository` via `primary_key: :account_id` (not the record's primary key).

**Associations**:
- `belongs_to :dataset` (via `dataset_id`)
- `belongs_to :assigned_to` (via `assigned_to_id` → `project_members.account_id`)
- `belongs_to :submitted_by` (via `submitted_by_id` → `project_members.account_id`)
- `belongs_to :reviewed_by` (via `reviewed_by_id` → `project_members.account_id`)
- `has_many :annotations`
- `has_many :entry_stats`

**Custom filters** (in `Entry::Repository`):
- `participated`: Filters entries where the given account_id matches assigned_to_id, submitted_by_id, or reviewed_by_id.
- `assigned`: Filters entries with `assigned_to_id IS NOT NULL` or `IS NULL`.

**Scoping** (`Entry::Repository#scoped`):

| Action              | Roles                                                                                   |
|---------------------|-----------------------------------------------------------------------------------------|
| `read`, `submit`    | project_owner (all), annotator (their assigned entries), reviewer (assigned entries + unassigned entries in `review` step, excluding entries they submitted) |
| `create/update/delete`| project_owner                                                                          |

The submit action uses `scoped(:read)` when writing to allow workflow transitions to proceed even when the user no longer owns the entry after reassignment. This is complemented by `use_system` repos in the service layer.

---

### Annotation::Record

Labeled data or markups on entries.

```ruby
# app/dataset/app/model/annotation.rb
module Annotation
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::Annotations

    field :id,              type: String, primary: true
    field :project_id,      type: String, readonly: true
    field :dataset_id,      type: String, readonly: true
    field :entry_id,        type: String, readonly: true
    field :shape_type,      type: String
    field :shape_args,      type: Hash
    field :category,        type: String
    field :properties,      type: Hash
    field :metadata,        type: Hash
    field :deleted_at,      type: Time, readonly: true
    field :deleted_by_email,type: String, readonly: true
    field :version,         type: Integer, readonly: true
    field :created_by_email,type: String, readonly: true
    field :created_at,      type: Time, readonly: true
    field :updated_at,      type: Time, readonly: true
  end
end
```

- **`shape_type`**: The plugin shape type, e.g. `"idah-video:bounding-box"`.
- **`shape_args`** (JSONB): The shape geometry. Tile keys written through `write_shape`/`write_shapes` live in the `annotation_shape` child table and are merged into `shape_args` on reads.
- **`category`**: The annotation category.
- **`properties`** / **`metadata`** (JSONB): Free-form extra data.
- **`deleted_at`** / **`deleted_by_email`**: Soft-delete tombstone. Read-only over the API — only `soft_delete`, `restore` and `create` (when duplicating a soft-deleted annotation) set them.
- **`version`**: Bumped on every write (see "Annotation change history" below). Read-only.
- **`created_by_email`**: Set from auth context at creation.

**Scoping** (`Annotation::Repository#scoped`):

| Action                       | Roles                                   |
|------------------------------|-----------------------------------------|
| `read`, `update`, `delete`   | project_owner (all), annotator/reviewer (only on entries assigned to them) |
| `create`                     | Bypasses scoping (handled in service layer via entry lookup) |

---

### NoteFeed::Record

Discussion threads anchored on entries or annotations.

```ruby
# app/dataset/app/model/note_feed.rb
module NoteFeed
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::NoteFeeds

    field :id,              type: String, primary: true
    field :project_id,      type: String, readonly: true
    field :dataset_id,      type: String, readonly: true
    field :entry_id,        type: String, readonly: true
    field :annotation_id,   type: String, readonly: true
    field :anchor_type,     type: String
    field :position,        type: Hash
    field :status,          type: String, readonly: true
    field :content_md,      type: String
    field :created_by_email,type: String, readonly: true
    field :edited_at,       type: Time
    field :created_at,      type: Time, readonly: true
    field :updated_at,      type: Time, readonly: true
  end
end
```

- **`anchor_type`**: How the note is anchored — `"annotation"` (linked to a specific annotation) or other values (position-based on the entry).
- **`position`** (JSONB): Coordinates or timestamp on the entry (e.g., `{ x: 0.5, y: 0.5 }` for images or `{ time: 12.5 }` for video).
- **`annotation_id`**: Required when `anchor_type == "annotation"`. Validated by `NoteFeed::ArgumentsSchema`.
- **`status`**: `pending` or `resolved`.
- **`content_md`**: Markdown content.
- Note feeds can only be created when the entry is in `in_progress` status and the workflow step is `annotate` or `review` (checked via `workflow.allowed_note_feed?`).

**Scoping** (`NoteFeed::Repository#scoped`):

| Action              | Roles                                                                                   |
|---------------------|-----------------------------------------------------------------------------------------|
| `read`, `create`    | project_owner (all), reviewer/annotator (assigned entries)                              |
| `update`, `delete`  | Own note feeds only, with same role constraints                                         |
| `resolve`           | project_owner (all), reviewer (assigned entries), annotator (own assigned entries only) |

---

### NoteComment::Record

Comments within note feed threads.

```ruby
# app/dataset/app/model/note_comment.rb
module NoteComment
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::NoteComments

    field :id,              type: String, primary: true
    field :note_feed_id,    type: String
    field :content_md,      type: String
    field :created_by_email,type: String, readonly: true
    field :edited_at,       type: Time
    field :created_at,      type: Time, readonly: true
    field :updated_at,      type: Time, readonly: true
  end
end
```

Scoping mirrors note_feeds — project_owners can read all, annotators/reviewers can read on entries assigned to them, and users can only update/delete own comments.

---

### ProjectMember::Record

Tracks membership of accounts in projects with roles.

```ruby
# app/dataset/app/model/project_member.rb
module ProjectMember
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::ProjectMembers

    field :id,            type: Integer, primary: true
    field :project_id,    type: String, readonly: true
    field :account_id,    type: Integer, readonly: true
    field :name,          type: [String, NilClass]
    field :email,         type: String
    field :role,          type: String
    field :invited_by_id, type: Integer, readonly: true
    field :disabled_at,   type: [Time, NilClass]
    field :created_at,    type: Time, readonly: true
    field :updated_at,    type: Time, readonly: true
  end
end
```

- **`account_id`**: Foreign key to IAM accounts (`bigint`).
- **`role`**: One of `"annotator"`, `"reviewer"`, `"project_owner"`.
- **`disabled_at`**: Soft-delete timestamp. Non-null = member is disabled.
- **Custom filters**: `organization_id__in` (joins through projects), `enabled` (filters by `disabled_at`).
- **`DuplicateFieldHelper`**: Used in `ProjectMembersExpo` to automatically sync `name` and `email` from IAM account update events.

**Scoping** (`ProjectMember::Repository#scoped`):

| Action                | Roles                              |
|-----------------------|------------------------------------|
| `read`                | project_owner, reviewer, annotator |
| `create`, `update`, `delete` | project_owner               |

---

### EntryStat::Record

Per-entry key-value statistics, recomputed on entry submission or error.

```ruby
# app/dataset/app/model/entry_stat.rb
module EntryStat
  class Record < Verse::Model::Record::Base
    type Resource::Dataset::EntryStats

    field :id,         type: String, primary: true
    field :entry_id,   type: String, readonly: true
    field :key,        type: String
    field :value,      type: String
    field :created_at, type: Time, readonly: true
    field :updated_at, type: Time, readonly: true
  end
end
```

Unique index on `(entry_id, key)`. Stats are read-only via the API and only updated by the recompute mechanism triggered on entry events.

---

## Endpoints

All HTTP endpoints use JSON:API format (`Content-Type: application/vnd.api+json`).

| Prefix             | Endpoints                                                                                                    |
|--------------------|--------------------------------------------------------------------------------------------------------------|
| `/projects`        | CRUD — `index`, `show`, `create`, `update`, `delete`                                                         |
| `/project_members` | `index`, `show`, `update`, `delete` + `POST /invite` (batch, all-or-nothing) + `POST /:id/resend_invitation` + event handler for account updates (sync name/email via `DuplicateFieldHelper`), account disable, account delete |
| `/datasets`        | CRUD + event handler for dataset completion (sends notification emails)                                      |
| `/entries`         | CRUD + `PATCH /:id/assign`, `GET /:id/select`, `POST /:id/submit`, `POST /:id/error`, event handlers for job completion/error |
| `/annotations`     | CRUD + `POST /_rpc` (JSON-RPC batch interface)                                                               |
| `/note_feeds`      | CRUD + `POST /:id/resolve`                                                                                   |
| `/note_comments`   | CRUD                                                                                                         |
| `/entry_stats`     | Read-only `index` and `show`; recomputed on entry `submitted`/`errored` events                               |

### Dashboard Category Counts

`GET /entries/category_counts` returns flat category rows. `group_by=category` (default) returns one row per category, including configured categories with zero annotations. `group_by=project`, `dataset`, or `entry` returns positive rows per group and category. Each row has `category`, `label`, `configured`, `annotation_count`, and only the ID for its group level. An unconfigured category uses its ID as its label; conflicting labels across datasets also fall back to the category ID.

`GET /entries/total_category_counts` returns annotation totals without a category dimension. `group_by=project` (default), `dataset`, or `entry` selects the group level. Explicitly requested dataset and entry IDs return a row even when their count is zero. Both endpoints use `dataset:entry_category_counts` read scope, so counts cover only entries visible to the caller; configured categories come from datasets the caller can read, including datasets with no visible annotation counts. The trigger counts non-deleted annotations by entry, category, and shape type. Both endpoints and both category list filters exclude system shapes declared by the currently loaded plugins.

Both endpoints accept `filter[project_id]`, optional `filter[dataset_id][]` and `filter[entry_id][]` (1–100 UUIDs each), and `group_by`. Entry IDs may supply the project scope on their own, but all must belong to one project. `category_counts` also accepts `filter[category]`. Invalid or inaccessible IDs, unknown filters or groups, and a missing scope return 422; an inaccessible project returns 404. `group_by=entry` requires a dataset or entry filter.

Dataset and entry grouping support `page[number]` and `page[size]` (default size 10, range 10–500). Each page contains all category rows for its selected groups, and `meta.more` indicates whether another page exists. Groups are selected by ID, except when grouping by dataset for a single category. Those datasets are ordered by annotation count descending, with dataset ID ascending to break ties.

When the request supplies IDs for the grouping level (dataset IDs for dataset grouping, or entry IDs for entry grouping), both endpoints return all matching groups in one response. Valid paging parameters are accepted and ignored. Category and project grouping reject paging parameters.

The dashboard fetches the category card, current dataset table page, and hover breakdowns separately. The hover looks up dataset names through the scoped datasets list API and displays the dataset ID when a name is unavailable.

### Entry-Specific Endpoints

#### Assign (`PATCH /entries/:id/assign`)
Assigns a project member to an entry.

```ruby
# Entry::Service#assign_member(id, assigned_to_id)
entries.assign(id, { assigned_to_id: })  # Publishes event "dataset:entries:assigned"
```

- Requires `assigned_to_id` (Integer) in the request body.
- Delegates to `Entry::Repository#assign`, which wraps the update in a `no_event` block (to avoid double-firing) and publishes the "assigned" resource event.
- The `on_project_member_disabled` event handler in `EntriesExpo` listens for `dataset:project_members:updated` events and calls `unassign_account_entries` when `disabled_at` is set — this unassigns all entries belonging to the disabled member.

#### Select (`GET /entries/:id/select`)
Self-assignment: the current user takes ownership of the entry.

```ruby
# Entry::Service#select(entry_id)
account_id = auth_context.metadata[:id]
entry = entries.find!(entry_id)
raise "already assigned" if entry.assigned_to_id && entry.assigned_to_id != account_id
entries.select(entry.id)
```

- Uses `scoped(:read)` when writing (select is viewed as a read-level action).
- The repository's `select` method publishes the "selected" resource event.

#### Submit (`POST /entries/:id/submit`)
Advances the entry through the workflow state machine.

1. Find entry with dataset included.
2. Instantiate workflow: `entry.dataset.entry_workflow.new(entries, entry, **opts)`.
3. `workflow.submit!` — AASM processes the transition.
4. `on_submit` callback computes new `wf_step`, `status`, `assigned_to_id`, `submitted_by_id`, `reviewed_by_id` and persists via `entries.submit(...)`.
5. `system_datasets_repo.update_progress!(entry.dataset.id)` updates dataset counters.
6. `system_entries_repo.find!(entry.id)` returns the updated entry (uses system repo to bypass auth — the user may have been reassigned away from the entry).

Optional submit attributes:
- `approved: true/false` — required when transitioning from `review` step.

#### Error (`POST /entries/:id/error`)
Flags an entry with an error state.

```ruby
entry_workflow.error!
entries.error(entry.id, { wf_step: "error", status: "errored" })
```

- Transitions from `annotate` or `review` to `error` state.

---

### JSON-RPC Annotations

Mounted at `/annotations/_rpc`:

```ruby
json_rpc http_path: "_rpc", batch_limit: 50, batch_failure: :stop
```

**Methods**: `show`, `create`, `update`, `delete`, `restore`, `write_shape`, `write_shapes`

- **Batch limit**: 50 calls per request. Exceeding returns an error.
- **batch_failure**: `:stop` — on any failure in a batch, processing stops and an error is returned.
- **Frontend usage**: The SvelteKit frontend uses `JsonRpcDatasource` which batches annotation mutations into groups of up to 50 calls within a 5-second window, then sends them as a single HTTP request.

RPC method schemas:
- `show`: takes `id` (String).
- `create`: takes `id`, `entry_id`, `shape_type`, `shape_args`, `category`, optional `properties`/`metadata`.
- `update`: takes `id`, `entry_id`, and any mutable field (`shape_type`, `shape_args`, `category`, `properties`, `metadata`).
- `delete`: takes `id` (String).
- `restore`: takes `id` (String).
- `write_shape`: takes `annotation_id`, `key`, optional `value` (Hash to upsert, nil to delete).
- `write_shapes`: takes `annotation_id` and `entries` (array of `{ key, value }`), writing several `annotation_shape` rows as one change.

The `update` RPC method uses `Annotation::Service#update_attr` which directly updates only the provided attributes (unlike the JSON:API `update` path which expects a full record). Both paths enforce the same rules in `Annotation::Repository#update`: read-only fields are ignored, `annotation_shape` keys are stripped from `shape_args`, and a blank `category` is rejected.

---

### Annotation change history

Every annotation write records who made it, what changed (old and new values) and when, in the same database transaction as the write.

**Table** (`annotation_changes`):

| Column | Meaning |
|--------|---------|
| `annotation_id` | The annotation (no FK — history outlives the annotation row) |
| `entry_id`, `project_id` | Denormalized for per-entry/per-project listing |
| `account_id` | The actor (null for system writes) |
| `account_email` | The actor's email (null for system writes) |
| `op` | `baseline` \| `created` \| `updated` \| `deleted` \| `restored` |
| `version` | The annotation version this row records |
| `changes` | `[[op, path, old, new], ...]` |
| `changed_at` | When the write happened |

**Change format**: each entry is `[op, path, old, new]`.

| Entry op | Meaning | `old` | `new` |
|----------|---------|-------|-------|
| `+` | added | `null` | value |
| `-` | removed | value | `null` |
| `~` | changed | value | value |

**Versions**: `annotations.version` starts at 1. New annotations are created at version 1 with a `created` row; every later write bumps the version and records that number. A write that changes nothing writes nothing and does not bump the version. The one-off backfill (`rake annotation_history:backfill`) gives every annotation without a version-1 row a `baseline` row: its state when tracking started, with no author.

**Baseline rows**: the one-off `annotation_history:backfill` rake task inserts a version-1 `baseline` row for every annotation that has none, so every annotation's history starts with a full snapshot without claiming it is the original creation. It rebuilds the state the way `AnnotationChange::Service#rebuild` does (current state with `annotation_shape` tiles merged, then every later row reverted), writes one `+` entry per non-nil tracked field, sets `changed_at` to the run time and both `account_id`/`account_email` to null (the card shows "system"), and is safe to re-run thanks to the unique `(annotation_id, version)` index.

**Repository write path**: all writes go through `Annotation::Repository` — `create`, `update` (with `op:`), `soft_delete`, `restore`, and `write_shapes`. Each runs inside `with_db_mode(:rw) { transaction { ... } }`, locks the row `FOR UPDATE`, computes the diff with `AnnotationDiff.call` (using manifest-declared identity keys), bumps the version literally, and inserts one history row via `record_change!`.

**Endpoints**: history is listed per annotation or per entry at `GET /annotation_changes` (filters: `annotation_id`, `entry_id`, `account_id`, `op__in`, `changed_at__gte`/`__lte`, `version__gte`/`__lte`), and any past version can be rebuilt at `GET /annotations/:id/versions/:version`.

**Visibility**: history visibility follows annotation visibility exactly — `AnnotationChange::Repository#scoped(:read)` delegates to `Annotation::Repository#scoped(:read)`. History of annotations that no longer exist is only reachable from a system context.

---

## Workflow State Machine

Defined in `app/dataset/app/model/workflow/` using the [AASM](https://github.com/aasm/aasm) gem.

### Base

```ruby
# app/dataset/app/model/workflow/base.rb
module Workflow
  class Base
    include AASM

    attr_reader :entries, :entry, :submit_opts

    def initialize(entries, entry, **opts)
      @entries = entries
      @entry = entry
      @submit_opts = opts
      aasm.current_state = entry.wf_step.to_sym if entry.wf_step
    end

    def new_state
      aasm.current_state
    end
  end
end
```

### SimpleReviewAnnotationWorkflow

```mermaid
stateDiagram-v2
    [*] --> start
    start --> annotate : submit
    annotate --> review : submit (if sampled)
    annotate --> done : submit (if not sampled)
    review --> done : submit (approved)
    review --> annotate : submit (rejected)
    annotate --> error : error
    review --> error : error
```

**States**: `start` (initial), `annotate`, `review`, `done`, `error`

**Transitions**:

| From        | To         | Event    | Condition                 |
|-------------|------------|----------|---------------------------|
| `start`     | `annotate` | `submit` | unconditional             |
| `annotate`  | `review`   | `submit` | `should_sample?`          |
| `annotate`  | `done`     | `submit` | `!should_sample?`         |
| `review`    | `done`     | `submit` | `approved?`               |
| `review`    | `annotate` | `submit` | `!approved?`              |
| `annotate`  | `error`    | `error`  | unconditional             |
| `review`    | `error`    | `error`  | unconditional             |

**Key methods**:

- `sample_rate`: Reads `entry.dataset.workflow_configuration[:sample_rate]`. Defaults to `1` (always sample).
- `should_sample?`: `rand < sample_rate` — probabilistic sampling for review.
- `approved?`: For review transitions, checks `submit_opts[:approved]`. Raises `Verse::Error::ValidationFailed` if missing the `:approved` key.
- `allowed_note_feed?`: Returns true only when `wf_step` is `annotate` or `review`. Used by `NoteFeed::Service` to prevent notes on done/errored entries.

**`on_submit` callback** (fires after a `submit` transition):

```ruby
def on_submit
  account_id = entries.auth_context.metadata[:id]

  assigned_to_id =
    case aasm.from_state
    when :start    then account_id  # self-assign after first submission
    when :annotate then @entry.reviewed_by_id  # assign to reviewer (or nil)
    when :review   then aasm.to_state == :annotate ? @entry.submitted_by_id : nil  # re-assign to annotator if rejected
    end

  submitted_by_id = aasm.from_state == :annotate ? account_id : @entry.submitted_by_id
  reviewed_by_id  = aasm.from_state == :review   ? account_id : @entry.reviewed_by_id

  entries.submit(entry.id, {
    wf_step: aasm.current_state.to_s,
    status: aasm.current_state == :done ? "completed" : "in_progress",
    assigned_to_id:,
    submitted_by_id:,
    reviewed_by_id:,
  })
end
```

This callback is responsible for persisting the new workflow state and computing ownership changes:

- **start → annotate**: assigns the submitter as `assigned_to_id`.
- **annotate → review**: transfers assignment to `reviewed_by_id` (the original reviewer; nil if unassigned).
- **annotate → done** (no sample): unassigns (nil).
- **review → done**: unassigns (nil), records reviewer.
- **review → annotate** (rejected): reassigns to the original annotator (`submitted_by_id`).

---

## Database Triggers

### Updated-at Cascade

Defined in migration `20250714000001_add_triggers_on_annotations.rb`. Three trigger functions cascade `updated_at` up the hierarchy:

```
annotation INSERT/UPDATE → trg_update_entry_on_annotation_change → entries.updated_at = NOW()
entries INSERT/UPDATE    → trg_update_dataset_on_entry_change    → datasets.updated_at = NOW()
datasets INSERT/UPDATE   → trg_update_project_on_dataset_change  → projects.updated_at = NOW()
```

This ensures that touching any descendant record propagates the timestamp to all ancestors. For example, creating an annotation on an entry immediately updates `entries.updated_at`, `datasets.updated_at`, and `projects.updated_at`.

### Dataset Entry Counters

Defined in migration `20250714000000_create_initial_schema.rb`. The PL/pgSQL function `update_dataset_entry_counters()` is invoked via a trigger on the `entries` table:

```sql
CREATE TRIGGER trg_update_dataset_entry_counters
AFTER INSERT OR UPDATE OR DELETE ON entries
FOR EACH ROW
EXECUTE FUNCTION update_dataset_entry_counters();
```

Behavior:

| Operation | Counter Effect                                                                          |
|-----------|-----------------------------------------------------------------------------------------|
| INSERT    | `entries_total_count += 1` on the dataset                                               |
| UPDATE status → `completed` or `errored` | `entries_completed_count += 1`                                         |
| UPDATE status → `in_progress` | `entries_in_progress_count += 1`                                                    |
| UPDATE status away from `in_progress` | `entries_in_progress_count -= 1`                                                    |
| DELETE    | Decrements total, completed (if applicable), and in_progress (if applicable)            |

The counters are then used by `Dataset::Repository#update_progress!` to compute `progress = completed_count / total_count` and transition the dataset status:

- `completed!` (sets `status: "completed"`, fires `"completed"` event) — when all entries are done.
- `in_progress!` (sets `status: "in_progress"`, fires `"in_progress"` event) — otherwise.

---

## Entry Assignment & Submission

The entry lifecycle is managed by `Entry::Service` with careful auth handling.

### Assign (`PATCH /entries/:id/assign`)

```ruby
def assign_member(id, assigned_to_id)
  entries.transaction do
    entries.assign(id, { assigned_to_id: })
    entries.find!(id)
  end
end
```

- **Repository**: `Entry::Repository#assign` wraps the update with `no_event` and publishes `event(name: "assigned")`.
- **Event flow**: The `"dataset:entries:assigned"` event is published via the Verse event system.
- **Unassign on disable**: `ProjectMember::Service#delete` sets `disabled_at` on the member record. This triggers an `updated` event on project_members. `EntriesExpo#on_project_member_disabled` catches it and calls `Entry::Service#unassign_account_entries`, which finds all entries assigned to that account in the project and sets `assigned_to_id = nil`.

### Select (`GET /entries/:id/select`)

Self-assignment for the current user:

```ruby
def select(entry_id)
  account_id = auth_context.metadata[:id]
  entry = entries.find!(entry_id)

  if entry.assigned_to_id && entry.assigned_to_id != account_id
    raise Verse::Error::Unauthorized, "You are not assigned to this entry"
  end

  entries.select(entry.id)
  entries.find!(entry.id)
end
```

- Uses `scoped(:read)` for the update — select is treated as a read-level action.
- Publishes the `"selected"` resource event.

### Submit (`POST /entries/:id/submit`)

The most complex operation in the service:

```ruby
def submit(entry_id, **opts)
  entries.transaction do
    # 1. Find entry with dataset included
    entry = entries.find!(entry_id, included: [:dataset])

    # 2. Instantiate workflow
    entry_workflow = entry.dataset.entry_workflow.new(entries, entry, **opts)

    # 3. AASM processes the transition
    entry_workflow.submit!

    # 4. on_submit callback persists new state via entries.submit(...)
    #    (This happens inside the AASM after callback)

    # 5. Update dataset progress
    system_datasets_repo.update_progress!(entry.dataset.id)

    # 6. Return via system repo (bypasses auth — user may have been reassigned)
    system_entries_repo.find!(entry.id, included: [:dataset])
  end
end
```

Key design decisions:

- **`use_system` repos** (`system_datasets_repo`, `system_entries_repo`): After workflow transition, the entry may be reassigned away from the current user (e.g., from annotate to review — the reviewer is now the assignee). The system repo bypasses auth scoping to allow the current user to read the result.
- **`entries.submit` publish event**: The repository publishes `event(name: "submitted")` which triggers `EntryStatsExpo#compute_stats_on_entry_submitted` to recompute entry statistics.
- **Scoped read for write**: The repository's `submit` method uses `scope: scoped(:read)` when updating, because submit requires read-level access (anyone who can read the entry can submit it).

---

## Project Member Invitation & Guards

Member creation for real actors goes through the guarded batch endpoint `POST /project_members/invite` (`ProjectMember::Service#invite`); the generic `create` service method and its route were removed.

**Project-level invite rules** (decided by the actor's **effective rank** on the project via `ProjectAccess::Service`, not the `can?` symbol):
- Only effective rank ≥ `project_owner` can invite or manage members (reviewers cannot).
- Assigning `project_owner` requires effective rank ≥ `org_owner`. A `project_owner` assigns `reviewer`/`annotator` only.
- Managing existing members (role change, disable, remove): a `project_owner` can manage rows up to and including `project_owner`; org_owner of the project's org and admin manage everything.
- A project invite **never** modifies the account: dataset calls the IAM invite with `role_name: "user"` and empty scope (a no-op for existing accounts). Access to the project comes from the membership.
- A disabled account cannot be invited to a project; the per-member error is generic (`This email can't be invited — contact an administrator`), because dataset cannot check the actor's IAM read scope.
- Batch invites validate every member first; if any fails, write nothing and return a per-email reason. Accounts are then provisioned (IAM invite) **outside** the membership transaction, so a failed membership write does not roll back already-provisioned accounts. Leftover pending accounts are harmless: they are un-joined, expire after 3 days, and are reused on retry.
- Membership `account_id`, `email`, `name` are resolved server-side from IAM; `invited_by_id` comes from `auth_context`. `role` is validated against the project roles enum.

**Resend invitation** (`POST /project_members/:id/resend_invitation`) is guarded by the project-level resend rule (the actor can manage that member), then delegates to `Api[:idah].iam.accounts.resend_invitation` with the service token. It rejects accounts that already joined and disabled accounts.

**No generic `create`:** `ProjectMember::Service#create` was removed; the frontend uses `invite`. Internal/system flows (e.g. `invite_single`) use the repository-level `create`.

### Project Access Resolver

`ProjectAccess::Service` (`app/service/project_access/service.rb`) resolves the effective access an actor has on a concrete project, using the system repositories so the result does not depend on repository scoping. It returns `:all` (admin/system), `:org_owner` (project in the actor's orgs), the actor's enabled membership role, or `nil`. `effective_rank` maps that to a `RoleHierarchy` rank. The actor's identity is passed explicitly (org ids from `auth_context.custom_scopes[:org]`, account id from `auth_context.metadata[:id]`); when `custom_scopes[:project]` is present (API keys), only those projects resolve to anything other than `nil`.

It is used by `ProjectMember::Service` authorisation **and** by the service-level create checks of `project`, `dataset`, `entry`, `annotation`, `note_feed`, `note_comment` and `label_config_template`. This means an org_owner who is a member of a foreign project is evaluated with their **membership role** there, not org_owner powers.

### Org_owner membership union in repositories

Every dataset repository's `as_org_owner` scope is the **union** of the org condition (projects of the actor's orgs) and the `as_user` condition for the same action (projects where the actor is an enabled member, with the same per-action role rules). Each branch is produced as a Sequel **condition** and combined with `Sequel.|`; API-key `custom_scopes[:project]` branches are unchanged (no union).

Per-repository notes:
- `note_feeds` / `note_comments`: `update`/`delete` are "own records" (`created_by_email`) in both branches, so the union stays "own records".
- `entry_stats`: the org branch joins `entries`+`projects`, the user branch joins `entries`+`project_members`; combined at condition level.
- `label_config_templates`: organization-level; union = actor's orgs ∪ orgs where the actor is an enabled `project_owner` (the existing `as_user` rule).

An org_owner of Org A who is a reviewer on an Org B project therefore sees exactly what a reviewer sees on Org B and nothing more; disabled memberships grant nothing; own-org behaviour is unchanged.

## Soft-Delete Pattern (ProjectMembers)

Project members are not physically deleted — they are soft-deleted via the `disabled_at` timestamp.

**Service layer** (`ProjectMember::Service#delete`):

```ruby
def delete(id)
  project_members.transaction do
    member = project_members.find!(id, included: [:project])
    project_members.update!(member.id, { disabled_at: Time.now })
    # ...send notification email via after_commit
  end
end
```

**Consequences**:
- All repository scoped queries filter `disabled_at IS NULL` on the member records they join against.
- The custom filter `enabled` in `ProjectMember::Repository` allows admins to query disabled members by passing `?filter[enabled]=false`.
- When a member is disabled, the `EntriesExpo#on_project_member_disabled` event handler unassigns all their entries.
- IAM account deletion cascades: `ProjectMembersExpo#on_account_deleted` calls `ProjectMember::Service#delete_account_members`, which iterates all memberships for that account and deletes them.
- IAM account disabling: `ProjectMembersExpo#on_account_updated` catches `disabled` events and calls `ProjectMember::Service#disable_account_members`.

---

## Entry Statistics System

### Architecture

Entry stats are computed on entry submission or error via the Entry Stats exposition event handlers:

```
entries:submitted  →  EntryStatsExpo#compute_stats_on_entry_submitted
entries:errored    →  EntryStatsExpo#compute_stats_on_entry_errored
```

Both call `EntryStats::Service#recompute(entry_id)`.

### Recomputation Flow

1. **`EntryStats::Service#recompute`**: Fetches entry with dataset and annotations preloaded (via system repo), then delegates to `EntryStats::Recompute.call(entry)`.

2. **`Recompute.call`**: Collects core stats via `CoreStats.call(entry)`, then collects plugin stats if a generator is registered for the entry's modality.

```ruby
def self.call(entry)
  stats = EntryStats::CoreStats.call(entry)

  # Plugin stats are collected via the Registry
  collect_plugin_stats(entry, stats)

  persist(entry.id, stats)
end
```

3. **Persistence**: Deletes all existing stats for the entry and bulk-inserts the new set in a single transaction.

### CoreStats

```ruby
def self.call(entry)
  config = entry.dataset.labeling_configuration || {}
  category_field = (config[:category_field] || :category).to_sym

  # Zero-fill configured category IDs
  configured_ids = config.each_value.flat_map { |tc| Array(tc[:values]).filter_map { |v| v[:id] } }
  label_counts = Hash.new(0)
  configured_ids.each { |id| label_counts[id] = 0 }

  # Zero-fill configured shape types from tool-type config keys
  shape_counts = Hash.new(0)
  config.each_key { |key| shape_counts[key.to_s.split(":", 2).last] = 0 if key.to_s.include?(":") }

  # Count annotations
  (entry.annotations || []).each do |anno|
    cat = anno.annotation&.dig(category_field)
    label_counts[cat] += 1 if cat

    type = anno.dimensions&.dig(:type)
    shape_counts[type.split(":", 2).last] += 1 if type
  end

  # Build result
  stats = { "annotation.count" => annotations.size.to_s }
  label_counts.each { |id, cnt| stats["category.#{id}.count"] = cnt.to_s }
  shape_counts.each { |type, cnt| stats["shape.#{type}.count"] = cnt.to_s }
  stats
end
```

**Stats produced**:
- `annotation.count` — total annotation count on the entry.
- `category.<id>.count` — one key per distinct category ID; configured IDs are zero-filled.
- `shape.<type>.count` — count per shape type (modality prefix stripped, e.g. `"idah-video:bounding-box"` → `"shape.bounding-box.count"`); configured shape types are zero-filled.

### Plugin Stats via Registry

```ruby
# app/dataset/app/service/entry_stats/registry.rb
module EntryStats
  module Registry
    def register(plugin_name, modality, klass)  # 1:1 modality → generator
    def get(modality)                            # Returns the registered generator class or nil
  end
end
```

- Plugins register stat generators per modality (1:1 mapping).
- Plugin generators receive an `emit` lambda and call it with `(key, value)` pairs.
- Key conflicts with core stats raise `StatKeyConflictError`.
- Plugin errors are caught and logged — core stats are always persisted even if plugin stats fail.

---

## Resource Constants

Defined in `common/lib/resource/dataset.rb` and used as JSON:API type identifiers and event channel names:

```ruby
module Resource
  module Dataset
    Projects       = "dataset:projects"
    ProjectMembers = "dataset:project_members"
    Datasets       = "dataset:datasets"
    Entries        = "dataset:entries"
    Annotations    = "dataset:annotations"
    NoteFeeds      = "dataset:note_feeds"
    NoteComments   = "dataset:note_comments"
    EntryStats     = "dataset:entry_stats"
  end
end
```

---

## DB Migrations

The Dataset Service has 7 migrations:

| File | Description |
|------|-------------|
| `20250714000000_create_initial_schema.rb` | Core schema: pg extensions (pg_trgm, uuid-ossp, pgcrypto), UUID v7/v8 functions, `updated_at` infrastructure. Tables: projects, datasets, entries, annotations, note_feeds, note_comments, project_members. Dataset entry counter trigger. |
| `20250714000001_add_triggers_on_annotations.rb` | Three cascade triggers propagating `updated_at` from annotations → entries → datasets → projects. |
| `20260105000000_add_disabled_at_to_project_members.rb` | Adds `disabled_at` column to project_members for soft-delete support. |
| `20260211000000_add_metadata_to_annotations.rb` | Adds `metadata` JSONB column to annotations for plugin data. |
| `20260416150800_add_filename_to_entries.rb` | Adds `name` column to entries (originally intended for filenames). |
| `20260528000000_create_entry_stats_table.rb` | Creates `entry_stats` table with unique index on `(entry_id, key)`. |

### Key Migration Patterns

- **Foreign keys**: All child tables use `on_delete: :cascade, on_update: :cascade` — deleting a project cascades to all datasets, entries, annotations, note_feeds, note_comments, and project_members.
- **UUIDs**: All primary keys use `uuid_generate_v7()` (time-ordered UUIDv7) for better index performance and natural ordering.
- **GIN indexes**: `created_by_email` columns on projects, annotations, note_feeds, and note_comments use `gin_trgm_ops` for trigram-based fuzzy search.
- **`Migration::Timestamps`**: Custom helper that installs `created_at`/`updated_at` columns and an `updated_at` trigger function. Each table gets its own trigger to auto-update `updated_at` on row modification.

---

## Jobs

The Dataset Service runs the shared job system (see [`guide/job-system.md`](job-system.md)) for the label-config check sweep and its follow-ups. It has:

- A `jobs` table (migration `20261217000000_create_jobs.rb`, same shape as Sync's).
- `Jobs::Record` / `Jobs::Repository < Jobs::RepositoryBase` with **system scope only** (`scope.all? { table }`) and no API.
- `Resource::Dataset::Jobs` (`dataset:jobs`).
- A listener-only `JobsExpo` (`app/expo/jobs_expo.rb`) that signals the scheduler on `created` and `rescheduled`, so a new job runs without waiting for the 60 s poll.
- `config/initializers/scheduler.rb` with `SCHEDULER` / `EXECUTOR` and `JobsBoot.start!`.

`JobsBoot.start!` (`app/util/jobs_boot.rb`) starts the scheduler and executor only in `:server` mode and for a single worker:

```ruby
module JobsBoot
  def self.start!
    return unless Verse.mode == :server
    return if ENV.fetch("PUMA_WORKERS", 1).to_i > 1

    SCHEDULER.start
    EXECUTOR.start
  end
end
```

`Verse.on_boot` also runs in `:task` and `:test`, and the one-off label-config check is a rake task that must not run the sweeps it queues. In multi-worker mode puma's `before_worker_boot` starts them per worker instead (and keeps the existing `Verse.event_manager.restart`).

---

## Event Flow Summary

```
ProjectMember disabled
  → Repository fires "dataset:project_members:updated"
  → EntriesExpo#on_project_member_disabled
  → Entry::Service#unassign_account_entries (sets assigned_to_id = nil)

Entry submitted
  → Entry::Repository#submit fires "dataset:entries:submitted"
  → EntryStatsExpo#compute_stats_on_entry_submitted
  → EntryStats::Service#recompute
  → EntryStats::Recompute.call (core + plugin stats persisted)

Entry errored
  → Entry::Repository#error fires "dataset:entries:errored"
  → EntryStatsExpo#compute_stats_on_entry_errored
  → EntryStats::Service#recompute

Dataset completed
  → Dataset::Repository#completed! fires "dataset:datasets:completed"
  → DatasetsExpo#on_dataset_completed
  → Dataset::Service#notify_dataset_completed (sends notification emails)

Job completed (media processing)
  → Media Service fires "media:jobs:completed"
  → EntriesExpo#on_job_completed
  → Entry::Service#mark_entries_status_as(job_id, "ready")

ProjectMember created
  → Repository fires "dataset:project_members:created"
  → (Handled by notification service or other subscribers via event system)
```

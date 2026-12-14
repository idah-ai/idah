import type { LabelValue } from "@/components/app/types";

export const logResourceTypes: LabelValue<string>[] = [
  /** IAM */
  { label: "Accounts", value: "accounts" },
  { label: "Account Sessions", value: "account_sessions" },
  { label: "Organizations", value: "organizations" },

  /** DATASET */
  { label: "Datasets", value: "datasets" },
  { label: "Entries", value: "entries" },
  { label: "Annotation", value: "annotations" },
  { label: "Projects", value: "projects" },
  { label: "Project Members", value: "project_members" },

  /** MEDIA */
  { label: "Medias", value: "medias" },

  /** SYNC */
  { label: "Exports", value: "exports" },

  /** SETTING */
  { label: "Storage Targets", value: "storage_targets" },
];

export type LogAction =
  | "created"
  | "updated"
  | "deleted"
  | "restored"
  | "logged_in"
  | "logged_out"
  | "assigned"
  | "unassigned"
  | "reopened"
  | "submitted"
  | "start"
  | "annotate"
  | "review"
  | "failed_log_in_attempt"
  | "exported";

export const logActions: LabelValue<LogAction>[] = [
  { label: "Created", value: "created" },
  { label: "Updated", value: "updated" },
  { label: "Deleted", value: "deleted" },
  { label: "Restored", value: "restored" },

  { label: "Login", value: "logged_in" },
  { label: "Logout", value: "logged_out" },

  { label: "Assigned", value: "assigned" },
  { label: "Unassigned", value: "unassigned" },
  { label: "Reopened", value: "reopened" },

  { label: "Submitted", value: "submitted" },
  { label: "Start", value: "start" },
  { label: "Annotate", value: "annotate" },
  { label: "Review", value: "review" },

  { label: "Failed Login Attempt", value: "failed_log_in_attempt" },

  { label: "Exported", value: "exported" },
];

export const annotationIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const lifecycle = ["created", "updated", "deleted"] as const;

// API resource names are provisional. Actions use the stored audit log values.
// Scope is the deepest hierarchy field recorded for this resource type.
export const logEventGroups = [
  {
    type: "accounts",
    resource: "account",
    scope: 0,
    actions: ["logged_in", "failed_log_in_attempt", ...lifecycle],
  },
  { type: "account_sessions", resource: "account_session", scope: 0, actions: ["logged_out"] },
  { type: "annotations", resource: "annotation", scope: 4, actions: [...lifecycle, "restored"] },
  { type: "datasets", resource: "dataset", scope: 2, actions: lifecycle },
  {
    type: "entries",
    resource: "entry",
    scope: 3,
    actions: [...lifecycle, "assigned", "unassigned", "reopened", "annotate", "review"],
  },
  { type: "projects", resource: "project", scope: 1, actions: lifecycle },
  { type: "project_members", resource: "project_member", scope: 1, actions: lifecycle },
  { type: "medias", resource: "media", scope: 0, actions: lifecycle },
  { type: "exports", resource: "export", scope: 1, actions: ["exported"] },
  { type: "organizations", resource: "organization", scope: 0, actions: lifecycle },
  { type: "storage_targets", resource: "storage_target", scope: 0, actions: lifecycle },
].map(({ type, resource, scope, actions }) => ({
  type,
  scope,
  label: logResourceTypes.find(({ value }) => value === type)?.label ?? "Annotations",
  choices: actions.map((action) => ({
    value: `${resource}:${action}`,
    label: logActions.find(({ value }) => value === action)?.label ?? action,
  })),
}));

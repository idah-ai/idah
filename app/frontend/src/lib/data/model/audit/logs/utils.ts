import { logResourceTypes } from "@/data/model/audit/logs/constants";
import { LogRecord } from "@/data/model/audit/logs/record";
import { DatasetRecord } from "@/data/model/dataset/dataset-record";
import { EntryRecord } from "@/data/model/dataset/entries/record";
import { ProjectMemberRecord } from "@/data/model/dataset/projects/members/record";
import { ProjectRecord } from "@/data/model/dataset/projects/project-record";
import { AccountRecord } from "@/data/model/iam/accounts/record";
import { OrganizationRecord } from "@/data/model/iam/organizations/record";
import { mediaBasePath, MediaRecord } from "@/data/model/media/medias/medias-record";
import { StorageTargetRecord } from "@/data/model/setting/storage_target/record";
import { ExportRecord } from "@/data/model/sync/exports/record";

import type { Hash } from "@/utils/types";

interface LogResourceDetail {
  ids: Array<string | number>;
  url: string;
  name: string | undefined;
}

/**
 * The label config version rows show the version from the stored metadata, with
 * no extra request: `<template_name> v<version>` for a template version, or
 * `Dataset config v<version>` for a dataset version.
 */
export function labelConfigVersionText(logRecord: LogRecord): string {
  const { metadata } = logRecord;
  const version = metadata?.version;
  if (version == null) return "";

  return metadata?.template_name ? `${metadata.template_name} v${version}` : `Dataset config v${version}`;
}

export function getLogResourceDetails(
  logRecord: LogRecord,
  opts: {
    accounts: AccountRecord[];
    organizations: OrganizationRecord[];
    projects: ProjectRecord[];
    projectMembers: ProjectMemberRecord[];
    datasets: DatasetRecord[];
    entries: EntryRecord[];
    medias: MediaRecord[];
    exports: ExportRecord[];
    storageTargets?: StorageTargetRecord[];
  },
) {
  const { action, resource_type, resource_id, project_id, dataset_id } = logRecord;
  const { accounts, organizations, projects, projectMembers, datasets, entries, medias, exports } = opts;
  const storageTargets = opts.storageTargets ?? [];

  /** 1. Construct resource hash */
  const resourceHash = logResourceTypes.reduce((acc, resourceType) => {
    acc[resourceType.value] = {
      ids: [],
      url: `/${resourceType.value}`,
      name: undefined,
    };
    return acc;
  }, {} as Hash<LogResourceDetail>);

  /**
   * 2. Populate resource hash. A type the list above doesn't know yet (a new service's resource) still gets an
   *    entry, so its rows show the resource id instead of breaking the table.
   */
  resourceHash[resource_type] ??= { ids: [], url: "", name: undefined };
  const resource = resourceHash[resource_type];
  switch (resource_type) {
    case "accounts": {
      /**
       * For all actions on accounts,
       * the `resource_id` is the email of the account
       */
      resource.name = accounts.find((account) => account.id === resource_id)?.email;

      switch (action) {
        case "logged_in": {
          resource.url = `/accounts?filters[email__match]=${resource_id}`;
          break;
        }
        case "failed_log_in_attempt": {
          const foundAccount = accounts.find((account) => account.email == String(resource_id));
          resource.url = foundAccount ? `/accounts?filters[email__match]=${foundAccount.email}` : "/accounts";
          break;
        }
        default: {
          const foundAccount = accounts.find((account) => account.id == String(resource_id));
          resource.url = foundAccount ? `/accounts?filters[email__match]=${foundAccount.email}` : "/accounts";
          break;
        }
      }

      break;
    }
    case "account_sessions": {
      /**
       * For resource_type = account_sessions (Logged out action)
       * the `resource_id` is the email of the account
       */
      resource.name = resource_id;
      resource.url = `/accounts?filters[email__match]=${resource_id}`;
      break;
    }
    case "organizations": {
      switch (action) {
        case "deleted": {
          resource.url = `/organizations`;
          break;
        }
        default: {
          // An organization has no page of its own: its projects page is where it opens.
          resource.url = `/organizations/${resource_id}/projects`;
          break;
        }
      }

      resource.name = organizations.find((organization) => organization.id == String(resource_id))?.name;
      break;
    }
    case "projects": {
      switch (action) {
        case "deleted": {
          resource.url = "/projects";
          break;
        }
        default: {
          resource.url = `/projects/${resource_id}/datasets`;
          break;
        }
      }

      resource.name = projects.find((project) => project.id == String(resource_id))?.name;
      break;
    }
    case "project_members": {
      const foundProjectMember = projectMembers.find((projectMember) => projectMember.id == String(resource_id));
      resource.url = foundProjectMember
        ? `/projects/${project_id}/members?filters[email__match]=${foundProjectMember.email}`
        : `/projects/${project_id}/members`;
      resource.name = foundProjectMember?.email || String(resource_id);
      break;
    }
    case "datasets": {
      switch (action) {
        case "deleted": {
          resource.url = `/projects/${project_id}/datasets`;
          break;
        }
        default: {
          resource.url = `/projects/${project_id}/datasets/${resource_id}/entries`;
          break;
        }
      }

      resource.name = datasets.find((dataset) => dataset.id == String(resource_id))?.name;
      break;
    }
    case "entries": {
      const foundEntry = entries.find((entry) => entry.id == String(resource_id));
      resource.url = `/projects/${project_id}/datasets/${dataset_id}/entries`;
      resource.name = foundEntry?.name;

      if (action !== "deleted" && foundEntry?.resource) {
        resource.url += `?filters[resource__match]=${encodeURIComponent(foundEntry.resource)}`;
      }
      break;
    }
    case "annotations": {
      resource.url = "";
      break;
    }
    case "label_config_versions": {
      // The version text comes from the stored metadata; the link opens the
      // dataset's labels page (a template version has no dataset).
      resource.name = labelConfigVersionText(logRecord);
      resource.url = dataset_id ? `/projects/${project_id}/datasets/${dataset_id}/labels` : "";
      break;
    }
    case "medias": {
      /**
       * As we don't have the pages for medias,
       * we will use the api endpoint to show the files of medias instead.
       */
      resource.url = `${mediaBasePath}/files/${resource_id}`;
      resource.name = medias.find((media) => media.resource == String(resource_id))?.filename;
      break;
    }
    case "exports": {
      resource.name = exports.find((exportRecord) => exportRecord.id == String(resource_id))?.filename ?? undefined;
      resource.url = `/projects/${project_id}/exports?filters[id]=${resource_id}`;
      break;
    }
    case "storage_targets": {
      // An archived target isn't listed anymore: its row keeps the id.
      const foundTarget = storageTargets.find((target) => target.id == String(resource_id));
      resource.name = foundTarget?.name;
      resource.url = foundTarget
        ? `/storage-targets?filters[name__match]=${encodeURIComponent(foundTarget.name)}`
        : "/storage-targets";
      break;
    }
    default: {
      break;
    }
  }

  return resourceHash;
}

// ---------------------------------------------------------------------------
// utils.test.ts — what the audit log page shows for a log's resource
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";

import { LogRecord } from "./record";
import { getLogResourceDetails, labelConfigVersionText } from "./utils";
import { StorageTargetRecord } from "@/data/model/setting/storage_target/record";

function log(resource_type: string, resource_id: string): LogRecord {
  return new LogRecord({
    type: LogRecord.type,
    id: "1",
    attributes: { action: "updated", resource_type, resource_id },
  });
}

const empty = {
  accounts: [],
  organizations: [],
  projects: [],
  projectMembers: [],
  datasets: [],
  entries: [],
  medias: [],
  exports: [],
};

describe("getLogResourceDetails", () => {
  it("does not generate a page link for annotation events", () => {
    const details = getLogResourceDetails(log("annotations", "annotation-id"), empty);

    expect(details.annotations.url).toBe("");
  });

  it("names a storage target and links to it", () => {
    const target = new StorageTargetRecord({
      type: StorageTargetRecord.type,
      id: "0194f5a2-0001",
      attributes: { name: "Acme bucket" },
    });

    const details = getLogResourceDetails(log("storage_targets", "0194f5a2-0001"), {
      ...empty,
      storageTargets: [target],
    });

    expect(details.storage_targets.name).toBe("Acme bucket");
    expect(details.storage_targets.url).toBe("/storage-targets?filters[name__match]=Acme%20bucket");
  });

  it("leaves an archived storage target unnamed, so its row shows the id", () => {
    const details = getLogResourceDetails(log("storage_targets", "0194f5a2-0002"), empty);

    expect(details.storage_targets.name).toBeUndefined();
    expect(details.storage_targets.url).toBe("/storage-targets");
  });

  it("gives a resource type it doesn't know an entry instead of nothing", () => {
    const details = getLogResourceDetails(log("future_things", "42"), empty);

    expect(details.future_things).toEqual({ ids: [], url: "", name: undefined });
  });

  it("links to the dataset entries when the logged entry is unavailable", () => {
    const entryLog = new LogRecord({
      type: LogRecord.type,
      id: "1",
      attributes: {
        action: "updated",
        resource_type: "entries",
        resource_id: "entry",
        project_id: "project",
        dataset_id: "dataset",
      },
    });

    expect(getLogResourceDetails(entryLog, empty).entries.url).toBe("/projects/project/datasets/dataset/entries");
  });
});

function versionLog(attributes: Record<string, unknown>): LogRecord {
  return new LogRecord({
    type: LogRecord.type,
    id: "1",
    attributes: { resource_type: "label_config_versions", resource_id: "version", ...attributes },
  });
}

describe("labelConfigVersionText", () => {
  it("names a template version", () => {
    const record = versionLog({ action: "created", metadata: { version: 2, template_name: "Vehicles" } });

    expect(labelConfigVersionText(record)).toBe("Vehicles v2");
  });

  it("names a dataset version", () => {
    const record = versionLog({ action: "created", metadata: { version: 3 } });

    expect(labelConfigVersionText(record)).toBe("Dataset config v3");
  });

  it("shows the version text for an applied event", () => {
    const record = versionLog({ action: "applied", metadata: { version: 2, previous_version: 1 } });

    expect(labelConfigVersionText(record)).toBe("Dataset config v2");
  });

  it("returns an empty string without a version", () => {
    const record = versionLog({ action: "created", metadata: {} });

    expect(labelConfigVersionText(record)).toBe("");
  });
});

describe("getLogResourceDetails label config versions", () => {
  it("shows the version text and links to the dataset's labels page", () => {
    const record = versionLog({
      action: "applied",
      project_id: "project",
      dataset_id: "dataset",
      metadata: { version: 2, template_name: "Vehicles", previous_version: 1 },
    });

    const details = getLogResourceDetails(record, empty);

    expect(details.label_config_versions.name).toBe("Vehicles v2");
    expect(details.label_config_versions.url).toBe("/projects/project/datasets/dataset/labels");
  });

  it("has no link for a template version", () => {
    const record = versionLog({ action: "created", metadata: { version: 1, template_name: "Vehicles" } });

    expect(getLogResourceDetails(record, empty).label_config_versions.url).toBe("");
  });
});

describe("getLogResourceDetails organizations", () => {
  it("links an organization to its projects page, as it has no page of its own", () => {
    const details = getLogResourceDetails(log("organizations", "13"), empty);

    expect(details.organizations.url).toBe("/organizations/13/projects");
  });

  it("links a deleted organization to the organizations list", () => {
    const deleted = new LogRecord({
      type: LogRecord.type,
      id: "2",
      attributes: { action: "deleted", resource_type: "organizations", resource_id: "13" },
    });

    expect(getLogResourceDetails(deleted, empty).organizations.url).toBe("/organizations");
  });
});

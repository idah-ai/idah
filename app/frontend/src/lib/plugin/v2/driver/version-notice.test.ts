// ---------------------------------------------------------------------------
// version-notice.test.ts — write-response dataset-version detection.
// ---------------------------------------------------------------------------

import { describe, expect, it } from "vitest";

import { datasetVersionFromResponse, isVersionOutdated } from "./version-notice";

describe("datasetVersionFromResponse", () => {
  it("reads the version off a write response", () => {
    expect(datasetVersionFromResponse({ dataset_label_config_version_id: "v2" })).toBe("v2");
  });

  it("returns null when the field is missing, empty or not a string", () => {
    expect(datasetVersionFromResponse(null)).toBeNull();
    expect(datasetVersionFromResponse(undefined)).toBeNull();
    expect(datasetVersionFromResponse(true)).toBeNull();
    expect(datasetVersionFromResponse({})).toBeNull();
    expect(datasetVersionFromResponse({ dataset_label_config_version_id: null })).toBeNull();
    expect(datasetVersionFromResponse({ dataset_label_config_version_id: "" })).toBeNull();
    expect(datasetVersionFromResponse({ dataset_label_config_version_id: 3 })).toBeNull();
  });
});

describe("isVersionOutdated", () => {
  it("is true only when the response carries a different version", () => {
    expect(isVersionOutdated("v1", { dataset_label_config_version_id: "v2" })).toBe(true);
    expect(isVersionOutdated("v1", { dataset_label_config_version_id: "v1" })).toBe(false);
  });

  it("is false when the response carries no version", () => {
    expect(isVersionOutdated("v1", {})).toBe(false);
    expect(isVersionOutdated("v1", null)).toBe(false);
  });

  it("is true when the tool loaded no version and the response carries one", () => {
    expect(isVersionOutdated(null, { dataset_label_config_version_id: "v1" })).toBe(true);
    expect(isVersionOutdated(undefined, { dataset_label_config_version_id: "v1" })).toBe(true);
  });
});

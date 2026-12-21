import { describe, expect, it } from "vitest";

import {
  errorDetail,
  isInvalidConfigError,
  isNotLatestError,
  isStaleError,
  NOT_LATEST_DETAIL,
  STALE_BASE_DETAIL,
  STALE_EXPECTED_DETAIL,
  versionLabel,
} from "./label-config-version.utils";

const rejected = (detail: string) => ({ status: 422, errors: [{ detail }] });

describe("errorDetail", () => {
  it("reads the first error's detail", () => {
    expect(errorDetail(rejected("boom"))).toBe("boom");
  });

  it("returns null for an unknown shape", () => {
    expect(errorDetail(new Error("boom"))).toBeNull();
    expect(errorDetail(null)).toBeNull();
  });
});

describe("isStaleError", () => {
  it("matches a stale base and a stale expected version", () => {
    expect(isStaleError(rejected(STALE_BASE_DETAIL))).toBe(true);
    expect(isStaleError(rejected(STALE_EXPECTED_DETAIL))).toBe(true);
  });

  it("does not match other rejections", () => {
    expect(isStaleError(rejected(NOT_LATEST_DETAIL))).toBe(false);
    expect(isStaleError(new Error("boom"))).toBe(false);
  });
});

describe("isNotLatestError", () => {
  it("matches the not-latest rejection", () => {
    expect(isNotLatestError(rejected(NOT_LATEST_DETAIL))).toBe(true);
    expect(isNotLatestError(rejected(STALE_BASE_DETAIL))).toBe(false);
  });
});

describe("isInvalidConfigError", () => {
  it("matches the fix-the-config rejection", () => {
    expect(isInvalidConfigError(rejected("fix the config first"))).toBe(true);
    expect(isInvalidConfigError(rejected("boom"))).toBe(false);
  });
});

describe("versionLabel", () => {
  it("names the template for a template-owned version", () => {
    expect(versionLabel({ label_config_version_owner: "template", label_config_version_number: 3 }, "Vehicles")).toBe(
      "Vehicles v3",
    );
  });

  it("falls back to 'Template' when the name is unknown", () => {
    expect(versionLabel({ label_config_version_owner: "template", label_config_version_number: 3 }, null)).toBe(
      "Template v3",
    );
  });

  it("labels a dataset-owned version", () => {
    expect(versionLabel({ label_config_version_owner: "dataset", label_config_version_number: 2 }, "Vehicles")).toBe(
      "Dataset config v2",
    );
  });
});

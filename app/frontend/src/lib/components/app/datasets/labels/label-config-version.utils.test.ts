import { describe, expect, it } from "vitest";

import {
  annotationsWithErrorsLabel,
  errorDetail,
  invalidConfigErrors,
  isInvalidConfigError,
  isNotLatestError,
  isStaleError,
  keepRefreshAction,
  NOT_LATEST_DETAIL,
  ownVersionsNote,
  STALE_BASE_DETAIL,
  STALE_EXPECTED_DETAIL,
  versionBadges,
  versionLabel,
  versionListHeading,
  versionParts,
  versionSource,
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
  it("matches the fix-the-config rejection as a prefix", () => {
    expect(isInvalidConfigError(rejected("fix the config first"))).toBe(true);
    expect(isInvalidConfigError(rejected("fix the config first: unknown property 'foo'"))).toBe(true);
    expect(isInvalidConfigError(rejected("boom"))).toBe(false);
    expect(isInvalidConfigError(rejected("not fix the config first"))).toBe(false);
  });
});

describe("invalidConfigErrors", () => {
  it("splits the schema errors appended to the detail", () => {
    expect(invalidConfigErrors(rejected("fix the config first: error one; error two"))).toEqual([
      "error one",
      "error two",
    ]);
  });

  it("returns an empty list for a bare detail or another error", () => {
    expect(invalidConfigErrors(rejected("fix the config first"))).toEqual([]);
    expect(invalidConfigErrors(rejected("boom"))).toEqual([]);
    expect(invalidConfigErrors(new Error("boom"))).toEqual([]);
  });
});

describe("versionLabel", () => {
  it("names the template for a template-owned version", () => {
    expect(versionLabel({ label_config_version_owner: "template", label_config_version_number: 3 }, "Vehicles")).toBe(
      "Template: Vehicles v3",
    );
  });

  it("falls back to a bare 'Template' when the name is unknown", () => {
    expect(versionLabel({ label_config_version_owner: "template", label_config_version_number: 3 }, null)).toBe(
      "Template: v3",
    );
  });

  it("labels a dataset-owned version", () => {
    expect(versionLabel({ label_config_version_owner: "dataset", label_config_version_number: 2 }, "Vehicles")).toBe(
      "Dataset configuration: v2",
    );
  });
});

describe("versionParts", () => {
  it("splits a template-owned version into kind, name and number", () => {
    expect(
      versionParts({ label_config_version_owner: "template", label_config_version_number: 3 }, "Vehicles"),
    ).toEqual({
      kind: "Template",
      name: "Vehicles",
      number: 3,
    });
  });

  it("leaves the name null when the template is unreadable", () => {
    expect(versionParts({ label_config_version_owner: "template", label_config_version_number: 3 }, null)).toEqual({
      kind: "Template",
      name: null,
      number: 3,
    });
  });

  it("labels a dataset-owned version", () => {
    expect(versionParts({ label_config_version_owner: "dataset", label_config_version_number: 2 }, "Vehicles")).toEqual(
      {
        kind: "Dataset configuration",
        name: null,
        number: 2,
      },
    );
  });
});

describe("keepRefreshAction", () => {
  it("keeps the editor when the version id is unchanged", () => {
    expect(keepRefreshAction({ editorBaseVersionId: "v1", nextVersionId: "v1", hasUnsavedChanges: true })).toBe("keep");
  });

  it("loads the new config when the version changed without unsaved edits", () => {
    expect(keepRefreshAction({ editorBaseVersionId: "v1", nextVersionId: "v2", hasUnsavedChanges: false })).toBe(
      "load",
    );
  });

  it("reports a conflict when the version changed with unsaved edits", () => {
    expect(keepRefreshAction({ editorBaseVersionId: "v1", nextVersionId: "v2", hasUnsavedChanges: true })).toBe(
      "conflict",
    );
  });
});

describe("versionSource", () => {
  it("shows the template's versions when the dataset is on a template", () => {
    expect(versionSource("template")).toBe("template");
  });

  it("shows the dataset's own versions when it is on its own config", () => {
    expect(versionSource("dataset")).toBe("dataset");
  });

  it("falls back to the dataset's own versions when the owner is unknown", () => {
    expect(versionSource(null)).toBe("dataset");
  });
});

describe("versionListHeading", () => {
  it("names the template when it is readable", () => {
    expect(versionListHeading("template", "Vehicles")).toBe("Versions of template Vehicles");
  });

  it("falls back to a generic heading when the template name is unavailable", () => {
    expect(versionListHeading("template", null)).toBe("Versions of this template");
  });

  it("names the dataset's own configuration", () => {
    expect(versionListHeading("dataset", "Vehicles")).toBe("Versions of this dataset's configuration");
  });
});

describe("versionBadges", () => {
  it("marks the in-use version as latest when it is the highest", () => {
    expect(versionBadges("v2", { inUseVersionId: "v2", latestVersionId: "v2" })).toEqual({ inUse: true, latest: true });
  });

  it("marks an in-use version that is older than the latest", () => {
    expect(versionBadges("v1", { inUseVersionId: "v1", latestVersionId: "v2" })).toEqual({
      inUse: true,
      latest: false,
    });
  });

  it("marks neither badge for another version", () => {
    expect(versionBadges("v1", { inUseVersionId: "v2", latestVersionId: "v3" })).toEqual({
      inUse: false,
      latest: false,
    });
  });
});

describe("ownVersionsNote", () => {
  it("is hidden at zero", () => {
    expect(ownVersionsNote(0)).toBeNull();
  });

  it("is singular at one", () => {
    expect(ownVersionsNote(1)).toBe("This dataset also has 1 version of its own.");
  });

  it("is plural above one", () => {
    expect(ownVersionsNote(3)).toBe("This dataset also has 3 versions of its own.");
  });
});

describe("annotationsWithErrorsLabel", () => {
  it("is singular at one", () => {
    expect(annotationsWithErrorsLabel(1)).toBe("1 annotation has errors");
  });

  it("is plural above one", () => {
    expect(annotationsWithErrorsLabel(4)).toBe("4 annotations have errors");
  });
});

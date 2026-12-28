import { describe, expect, it } from "vitest";

import { copyRulePayload, type CopyRuleSource } from "./copy-rule";

const config = { "idah-video:bounding-box": { values: [], properties: [] } };

const source = (overrides: Partial<CopyRuleSource> = {}): CopyRuleSource => ({
  label_config_version_owner: "dataset",
  label_config_newer_version_available: false,
  labeling_configuration: config,
  template_id: null,
  template_archived: false,
  ...overrides,
});

describe("copyRulePayload", () => {
  it("points at the template when the source is on the latest version of a non-archived template", () => {
    expect(copyRulePayload(source({ label_config_version_owner: "template", template_id: 42 }))).toEqual({
      label_config_template_id: "42",
    });
  });

  it("copies the config when the source is on its own config", () => {
    expect(copyRulePayload(source({ label_config_version_owner: "dataset" }))).toEqual({
      labeling_configuration: config,
    });
  });

  it("copies the config when the source is behind its template", () => {
    expect(
      copyRulePayload(
        source({ label_config_version_owner: "template", template_id: 42, label_config_newer_version_available: true }),
      ),
    ).toEqual({ labeling_configuration: config });
  });

  it("copies the config when the source's template is archived", () => {
    expect(
      copyRulePayload(source({ label_config_version_owner: "template", template_id: 42, template_archived: true })),
    ).toEqual({ labeling_configuration: config });
  });

  it("copies the config when the template id is unknown", () => {
    expect(copyRulePayload(source({ label_config_version_owner: "template", template_id: null }))).toEqual({
      labeling_configuration: config,
    });
  });

  it("copies the config when the source has no version owner", () => {
    expect(copyRulePayload(source({ label_config_version_owner: null }))).toEqual({
      labeling_configuration: config,
    });
  });
});

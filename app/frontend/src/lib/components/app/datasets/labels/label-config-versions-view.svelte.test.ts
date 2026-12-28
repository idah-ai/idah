// ---------------------------------------------------------------------------
// label-config-versions-view.svelte.test.ts — the version view's default
// selection, fallback, sticky user choice and failed-load handling.
// ---------------------------------------------------------------------------
import { describe, expect, it, vi } from "vitest";

import {
  LabelConfigVersionsView,
  resolveDefaultVersionId,
} from "@/components/app/datasets/labels/label-config-versions-view.svelte";
import type { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";
import type { IConfig } from "@/plugin/v2/types";

function version(id: string, number: number, config: IConfig = {}): LabelConfigVersionRecord {
  return { id, version: number, labeling_configuration: config } as unknown as LabelConfigVersionRecord;
}

const aConfig = (): IConfig => ({ "idah-video:polygon": { values: [], properties: [] } });

describe("resolveDefaultVersionId", () => {
  const orderedIds = ["v3", "v2", "v1"];

  it("selects the host's version when it is in the list (dataset page: the one in use)", () => {
    expect(resolveDefaultVersionId("v2", orderedIds, "v3")).toBe("v2");
  });

  it("selects the latest when the host passes none (template sheet)", () => {
    expect(resolveDefaultVersionId(null, orderedIds, "v3")).toBe("v3");
    expect(resolveDefaultVersionId(undefined, orderedIds, "v3")).toBe("v3");
  });

  it("falls back to the latest when the host's version is not in the list", () => {
    expect(resolveDefaultVersionId("gone", orderedIds, "v3")).toBe("v3");
  });

  it("returns null for an empty list", () => {
    expect(resolveDefaultVersionId("v1", [], null)).toBeNull();
  });
});

describe("LabelConfigVersionsView", () => {
  it("follows the host's default until the user picks a version", () => {
    const view = new LabelConfigVersionsView(vi.fn());

    view.followDefault("v2");
    expect(view.selectedVersionId).toBe("v2");

    // e.g. the in-use version moved after a save or apply
    view.followDefault("v3");
    expect(view.selectedVersionId).toBe("v3");
  });

  it("keeps the user's choice across a list refresh", () => {
    const view = new LabelConfigVersionsView(vi.fn());

    view.followDefault("v2");
    view.pick("v1");
    expect(view.selectedVersionId).toBe("v1");

    // A refresh that changes the default must not replace the user's choice.
    view.followDefault("v3");
    expect(view.selectedVersionId).toBe("v1");
  });

  it("loads a version's config through the loader and marks it loaded", async () => {
    const applied = vi.fn();
    const config = aConfig();
    const loader = vi.fn(async () => config);
    const view = new LabelConfigVersionsView(applied);

    await view.load(version("v1", 1), loader);

    expect(loader).toHaveBeenCalledTimes(1);
    expect(applied).toHaveBeenCalledWith(config);
    expect(view.loadedVersionId).toBe("v1");
    expect(view.failed).toBe(false);

    view.selectedVersionId = "v1";
    expect(view.isLoaded).toBe(true);
  });

  it("does not load the same version twice", async () => {
    const loader = vi.fn(async () => aConfig());
    const view = new LabelConfigVersionsView(vi.fn());

    await view.load(version("v1", 1), loader);
    await view.load(version("v1", 1), loader);

    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("shows a failure and no config when the load throws", async () => {
    const applied = vi.fn();
    const onError = vi.fn();
    const error = new Error("boom");
    const loader = vi.fn(async () => {
      throw error;
    });
    const view = new LabelConfigVersionsView(applied, onError);

    await view.load(version("v1", 1), loader);

    expect(view.failed).toBe(true);
    expect(view.loadedVersionId).toBeNull();
    expect(applied).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(error);

    view.selectedVersionId = "v1";
    expect(view.isLoaded).toBe(false);
  });

  it("treats a missing config as a failure (never shows an empty config)", async () => {
    const applied = vi.fn();
    const view = new LabelConfigVersionsView(applied);

    await view.load(version("v1", 1), async () => undefined);

    expect(view.failed).toBe(true);
    expect(applied).not.toHaveBeenCalled();
    expect(view.loadedVersionId).toBeNull();
  });

  it("uses the embedded config when no loader is given (the template sheet)", async () => {
    const applied = vi.fn();
    const config = aConfig();
    const view = new LabelConfigVersionsView(applied);

    await view.load(version("v1", 1, config));

    expect(applied).toHaveBeenCalledWith(config);
    expect(view.loadedVersionId).toBe("v1");
    expect(view.failed).toBe(false);
  });
});

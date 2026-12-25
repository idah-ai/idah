// ---------------------------------------------------------------------------
// label-config-versions-view.svelte.ts — Selection and load state for the
// read-only version view shared by the dataset labels page and the template
// management sheet.
//
// The view opens on a version (the one in use on the dataset page, the latest
// in the template sheet), keeps the user's choice across list refreshes, and
// loads a version's config only while its tab is open. Keeping that logic here
// (rather than in the component) makes it unit-testable.
// ---------------------------------------------------------------------------
import type { LabelConfigVersionRecord } from "@/data/model/dataset/label-config-version/record";
import type { IConfig } from "@/plugin/v2/types";

/** Loads a version's config when it is opened. */
export type VersionConfigLoader = (
  version: LabelConfigVersionRecord,
) => Promise<IConfig | undefined> | IConfig | undefined;

/**
 * The version to select by default: the host's preferred id when it is still in
 * the list, otherwise the latest.
 */
export function resolveDefaultVersionId(
  defaultVersionId: string | null | undefined,
  orderedVersionIds: readonly string[],
  latestVersionId: string | null,
): string | null {
  if (defaultVersionId && orderedVersionIds.includes(defaultVersionId)) return defaultVersionId;
  return latestVersionId;
}

export class LabelConfigVersionsView {
  /** The selected version id. */
  selectedVersionId = $state<string | null>(null);
  /** Set once the user opens a version themselves. */
  userPicked = $state(false);
  /** A config load is in flight. */
  loading = $state(false);
  /** The last load failed, or returned no config. */
  failed = $state(false);
  /**
   * The id whose config is currently applied. The editor is shown only when it
   * matches the selection, so a failed or pending load never shows another
   * version's config (or an empty one) under the selected version.
   */
  loadedVersionId = $state<string | null>(null);
  // Guards against a slow load overwriting a newer selection.
  #token = 0;

  constructor(
    /** Apply a loaded config to the read-only controller. */
    private readonly applyConfig: (config: IConfig) => void,
    /** Called when a load throws, so the host can surface it. */
    private readonly onError?: (error: unknown) => void,
  ) {}

  /** Whether the applied config belongs to the selected version. */
  get isLoaded(): boolean {
    return this.selectedVersionId !== null && this.loadedVersionId === this.selectedVersionId;
  }

  /** Follow the host's default until the user picks a version themselves. */
  followDefault(resolvedDefaultId: string | null): void {
    if (!this.userPicked) this.selectedVersionId = resolvedDefaultId;
  }

  /** The user opened a version: a later list refresh must not replace it. */
  pick(id: string): void {
    this.userPicked = true;
    this.selectedVersionId = id;
  }

  /**
   * Load a version's config; a no-op when it is already the loaded one. Without
   * a loader the config embedded in the version is used (the template sheet).
   */
  async load(version: LabelConfigVersionRecord, loader?: VersionConfigLoader): Promise<void> {
    if (version.id === this.loadedVersionId) return;

    const token = ++this.#token;
    this.loading = true;
    this.failed = false;
    this.loadedVersionId = null;

    if (!loader) {
      this.applyConfig(version.labeling_configuration);
      this.loadedVersionId = version.id;
      this.loading = false;
      return;
    }

    try {
      const config = await loader(version);
      if (token !== this.#token) return;
      if (!config) {
        // Never show an empty config under a version that failed to load.
        this.failed = true;
        return;
      }
      this.applyConfig(config);
      this.loadedVersionId = version.id;
    } catch (error) {
      if (token === this.#token) {
        this.failed = true;
        this.onError?.(error);
      }
    } finally {
      if (token === this.#token) this.loading = false;
    }
  }
}

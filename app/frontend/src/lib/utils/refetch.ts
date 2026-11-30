import { writable } from "svelte/store";

interface Refetch {
  list: Date;
  get: Date;
}

export interface Refetches {
  /** IAM */
  accounts: Refetch;
  apiKeys: Refetch;

  /** DATASET */
  projects: Refetch;
  projectMembers: Refetch;
  datasets: Refetch;
  entries: Refetch;
  organizations: Refetch;
  noteFeeds: Refetch;
  noteComments: Refetch;
  labelConfigTemplates: Refetch;

  /** SETTING */
  accountSettings: Refetch;
  storageTargets: Refetch;

  /** SYNC */
  jobs: Refetch;
  exports: Refetch;

  /** AUDIT */
  logs: Refetch;

  /** NOTIFICATION */
  webhooks: Refetch;
}

export type RefetchesKey = keyof Refetches;

export const refetches = writable<Refetches>({
  /** IAM */
  accounts: {
    list: new Date(),
    get: new Date(),
  },
  apiKeys: {
    list: new Date(),
    get: new Date(),
  },

  /** DATASET */
  projects: {
    list: new Date(),
    get: new Date(),
  },
  projectMembers: {
    list: new Date(),
    get: new Date(),
  },
  datasets: {
    list: new Date(),
    get: new Date(),
  },
  entries: {
    list: new Date(),
    get: new Date(),
  },
  organizations: {
    list: new Date(),
    get: new Date(),
  },
  noteFeeds: {
    list: new Date(),
    get: new Date(),
  },
  noteComments: {
    list: new Date(),
    get: new Date(),
  },
  labelConfigTemplates: {
    list: new Date(),
    get: new Date(),
  },

  /** SETTING */
  accountSettings: {
    list: new Date(),
    get: new Date(),
  },
  storageTargets: {
    list: new Date(),
    get: new Date(),
  },

  /** SYNC */
  jobs: {
    list: new Date(),
    get: new Date(),
  },
  exports: {
    list: new Date(),
    get: new Date(),
  },

  /** AUDIT */
  logs: {
    list: new Date(),
    get: new Date(),
  },

  /** NOTIFICATION */
  webhooks: {
    list: new Date(),
    get: new Date(),
  },
});

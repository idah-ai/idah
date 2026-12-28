import { describe, expect, it, vi } from "vitest";

import { getCache, setCache } from "@/data/Cache";
import { labelConfigTemplateBasePath, labelConfigTemplateDataSource } from "./record";

describe("labelConfigTemplateDataSource.unarchive", () => {
  it("clears the cached list and record after a successful unarchive", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({
        data: { type: "dataset:label_config_templates", id: "1", attributes: { name: "Cars" } },
      }),
    });

    setCache(labelConfigTemplateBasePath, "list-signature", { data: [] });
    setCache(`${labelConfigTemplateBasePath}/1`, "record-signature", { data: {} });

    await labelConfigTemplateDataSource.unarchive("1");

    expect(getCache(labelConfigTemplateBasePath, "list-signature")).toBeUndefined();
    expect(getCache(`${labelConfigTemplateBasePath}/1`, "record-signature")).toBeUndefined();
  });
});

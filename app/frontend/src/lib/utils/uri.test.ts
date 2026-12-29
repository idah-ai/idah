import { describe, expect, it } from "vitest";
import { encodeUri } from "./uri";

describe("encodeUri", () => {
  it("encodes nested objects", () => {
    expect(encodeUri({ fields: { "iam:organizations": ["name"] } })).toEqual(
      "fields%5Biam%3Aorganizations%5D%5B%5D=name",
    );
  });

  it("encodes an array of scalars as repeated `key[]` params", () => {
    expect(encodeUri({ filter: { id__in: ["1", "2"] } })).toEqual(
      "filter%5Bid__in%5D%5B%5D=1&filter%5Bid__in%5D%5B%5D=2",
    );
  });

  it("flattens nested arrays instead of emitting indexed keys", () => {
    const query = encodeUri({ filter: { id__in: [["1", "2"], ["3"], [], [[]]] } });

    expect(query).toEqual(
      "filter%5Bid__in%5D%5B%5D=1&filter%5Bid__in%5D%5B%5D=2&filter%5Bid__in%5D%5B%5D=3",
    );
    expect(query).not.toContain("%5B0%5D");
    expect(query).not.toContain("&&");
  });
});

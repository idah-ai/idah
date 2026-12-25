import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LatestValueWriter } from "./latest-value-writer";

describe("LatestValueWriter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves only the latest value of a burst", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const writer = new LatestValueWriter<number>(save);

    const writes = Array.from({ length: 30 }, (_, i) => writer.write("opacity", i));
    await vi.advanceTimersByTimeAsync(300);
    await Promise.all(writes);

    expect(save).toHaveBeenCalledExactlyOnceWith("opacity", 29);
  });

  it("debounces each key separately", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const writer = new LatestValueWriter<number>(save);

    void writer.write("a", 1);
    void writer.write("b", 2);
    await vi.advanceTimersByTimeAsync(300);

    expect(save.mock.calls).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });

  it("reports a failed save once, on the latest write", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    const writer = new LatestValueWriter<number>(save);

    const results = Promise.allSettled([writer.write("opacity", 1), writer.write("opacity", 2)]);
    await vi.advanceTimersByTimeAsync(300);

    expect((await results).map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  });

  it("waits for the current save before sending the next value", async () => {
    let finishFirst = () => {};
    const save = vi
      .fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)))
      .mockResolvedValue(undefined);
    const writer = new LatestValueWriter<number>(save);

    void writer.write("opacity", 1);
    await vi.advanceTimersByTimeAsync(300);
    void writer.write("opacity", 2);
    await vi.advanceTimersByTimeAsync(900);
    expect(save).toHaveBeenCalledTimes(1);

    finishFirst();
    await vi.advanceTimersByTimeAsync(300);
    expect(save).toHaveBeenLastCalledWith("opacity", 2);
  });

  it("flushes the latest value at once, even while another save is running", async () => {
    const save = vi.fn().mockReturnValue(new Promise<void>(() => {}));
    const writer = new LatestValueWriter<number>(save);

    void writer.write("opacity", 1);
    await vi.advanceTimersByTimeAsync(300);
    void writer.write("opacity", 2);
    writer.flush();

    expect(save).toHaveBeenLastCalledWith("opacity", 2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("does nothing on flush when no value is queued", () => {
    const save = vi.fn();
    new LatestValueWriter<number>(save).flush();
    expect(save).not.toHaveBeenCalled();
  });
});

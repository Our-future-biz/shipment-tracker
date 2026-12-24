import { describe, expect, it, vi } from "vitest";
import { createActionDialog } from "./useActionDialog";

const dialog = () => {
  const show = vi.fn();
  const busy = vi.fn();
  return { show, busy, ...createActionDialog<string>(show, busy) };
};

describe("useActionDialog", () => {
  it("writes once for two presses at once, and nothing after it closed", async () => {
    const d = dialog();
    const work = vi.fn(async () => true);
    d.open("a");
    await Promise.all([d.run(work), d.run(work)]);
    await d.run(work);
    expect(work).toHaveBeenCalledTimes(1);
    expect(work).toHaveBeenCalledWith("a");
    expect(d.show).toHaveBeenLastCalledWith(null);
  });

  it("neither closes nor opens for something else while it writes", async () => {
    const d = dialog();
    let done = (_ok: boolean) => {};
    d.open("a");
    const running = d.run(() => new Promise<boolean>((resolve) => (done = resolve)));
    d.close();
    d.open("b");
    expect(d.show.mock.calls).toEqual([["a"]]);
    done(true);
    await running;
    expect(d.show.mock.calls).toEqual([["a"], [null]]);
  });

  it("stays open, and can write again, when the write was refused or failed", async () => {
    const d = dialog();
    d.open("a");
    await d.run(async () => false);
    await expect(d.run(() => Promise.reject(new Error("x")))).rejects.toThrow("x");
    expect(d.show.mock.calls).toEqual([["a"]]);
    expect(d.busy).toHaveBeenLastCalledWith(false);
    const work = vi.fn(async () => true);
    await d.run(work);
    expect(work).toHaveBeenCalledTimes(1);
  });
});

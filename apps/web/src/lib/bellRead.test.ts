import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIError, ErrCode, type interfaces } from "@/lib/api";
import { createBellReader } from "./bellRead";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const answer = (parts: interfaces.BellPart[]) => vi.fn<(parts: string[]) => Promise<interfaces.BellPart[]>>(async () => parts);
const direct = (data: unknown = "direct") => vi.fn(async () => data);
/** What each read came to, after the gathering time. */
const settled = async (reads: Promise<unknown>[]) => {
  const all = Promise.allSettled(reads);
  await vi.advanceTimersByTimeAsync(20);
  return (await all).map((r) => (r.status === "fulfilled" ? r.value : (r.reason as Error)));
};

describe("bellRead", () => {
  it("asks for the parts of one moment in one request, each once, and for later ones in the next", async () => {
    const send = answer([{ part: "noticeboard", data: "n" }, { part: "fxAlerts", data: "f" }]);
    const read = createBellReader(send);
    const own = direct();
    expect(await settled([read("noticeboard", own), read("fxAlerts", own), read("noticeboard", own)])).toEqual(["n", "f", "n"]);
    expect(send.mock.calls).toEqual([[["noticeboard", "fxAlerts"]]]);
    await settled([read("fxAlerts", own)]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(own).not.toHaveBeenCalled();
  });

  it("fails only the part that failed, with its own error", async () => {
    const read = createBellReader(answer([{ part: "noticeboard", data: null }, { part: "fxAlerts", code: "permission_denied", message: "Not yours" }]));
    const [notices, alerts] = await settled([read("noticeboard", direct()), read("fxAlerts", direct())]);
    expect(notices).toBeNull();
    expect(alerts).toBeInstanceOf(APIError);
    expect(alerts).toMatchObject({ code: "permission_denied", message: "Not yours", status: 403 });
  });

  it("reads a part the server does not know from its own endpoint", async () => {
    const read = createBellReader(answer([{ part: "noticeboard", code: "not_found" }]));
    expect(await settled([read("noticeboard", direct("own")), read("fxAlerts", direct("too"))])).toEqual(["own", "too"]);
  });

  it("with a server that has no one read: every part on its own, asked again after five minutes", async () => {
    let now = 0;
    const send = vi.fn(async (): Promise<interfaces.BellPart[]> => {
      throw new APIError(404, { code: ErrCode.NotFound, message: "endpoint not found" });
    });
    const read = createBellReader(send, () => now);
    expect(await settled([read("noticeboard", direct("a"))])).toEqual(["a"]);
    expect(await settled([read("noticeboard", direct("b"))])).toEqual(["b"]);
    expect(send).toHaveBeenCalledTimes(1);
    now = 5 * 60_000;
    await settled([read("noticeboard", direct())]);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("a request that did not get through fails every part of it, and asks nothing else", async () => {
    const down = new Error("down");
    const own = direct();
    const read = createBellReader(vi.fn(async () => Promise.reject(down)));
    expect(await settled([read("noticeboard", own), read("fxAlerts", own)])).toEqual([down, down]);
    expect(own).not.toHaveBeenCalled();
  });
});

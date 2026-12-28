import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { confirmLeaveApp, savingScreens, stayAfterAll } from "@/lib/confirmLeave";

const session = vi.hoisted(() => ({ token: "t" as string | null }));
vi.mock("@/lib/auth/pageSession", async (original) => ({ ...(await original<object>()), sessionToken: () => session.token }));

import { askOnUnload, askWhileSaving, askWhileWriting } from "./useAskWhileSaving";
import { MASTER_JOB_COSTS_WRITE_KEY, MASTER_JOB_WRITE_KEY } from "./useMasterJobs";
import { SHIPMENT_COSTS_WRITE_KEY, SHIPMENT_WRITE_KEY } from "./useShipments";

// SH30-1058, SH30-1474: a page reloaded while saves were still waiting their turn lost them unsaid.
describe("closing or reloading the page while a shipment is being saved", () => {
  let page: EventTarget;
  let queryClient: QueryClient;
  let off: () => void;
  const asked = () => !page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const save = (mutationKey: readonly unknown[]) => {
    let answer!: () => void;
    const done = queryClient
      .getMutationCache()
      .build(queryClient, { mutationKey, mutationFn: () => new Promise<void>((resolve) => (answer = resolve)) })
      .execute(undefined);
    return async () => {
      await vi.waitFor(() => expect(answer).toBeTypeOf("function"));
      answer();
      await done;
    };
  };

  beforeEach(() => {
    session.token = "t";
    page = new EventTarget();
    vi.stubGlobal("window", page);
    queryClient = new QueryClient();
    off = askWhileSaving(queryClient);
  });
  afterEach(() => {
    off();
    vi.unstubAllGlobals();
  });

  it("is asked about from the first save until the last one is stored", async () => {
    expect(asked()).toBe(false);
    const first = save(SHIPMENT_WRITE_KEY);
    const second = save(SHIPMENT_WRITE_KEY);
    expect(asked()).toBe(true);
    await vi.waitFor(() => expect(savingScreens.size).toBe(1));
    await first();
    expect(asked()).toBe(true);
    await second();
    expect(asked()).toBe(false);
    await vi.waitFor(() => expect(savingScreens.size).toBe(0));
  });

  it.each([
    ["field", MASTER_JOB_WRITE_KEY],
    ["buying cost", [...MASTER_JOB_COSTS_WRITE_KEY, "m1"]],
  ])("is asked about for a master job's %s too", async (_what, key) => {
    const write = save(key);
    expect(asked()).toBe(true);
    await write();
    expect(asked()).toBe(false);
  });

  // Review of system-30: a line of a shipment's Costs Breakdown still being saved was lost on a reload unasked.
  it("is asked about for a line of a shipment's Costs Breakdown too", async () => {
    const write = save([...SHIPMENT_COSTS_WRITE_KEY, "s1"]);
    expect(asked()).toBe(true);
    await write();
    expect(asked()).toBe(false);
  });

  it("is not asked about for other saves, once the session is over, or once taken off", async () => {
    const other = save(["something-else"]);
    expect(asked()).toBe(false);
    await other();
    const write = save(SHIPMENT_WRITE_KEY);
    session.token = null;
    expect(asked()).toBe(false);
    session.token = "t";
    expect(asked()).toBe(true);
    off();
    expect(asked()).toBe(false);
    await write();
  });
});

// Found while checking LP30-2496: a figure typed in Dimensions, its field not left yet, was lost on a reload.
describe("closing or reloading the page while a field is being typed in", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is asked about only while something typed is unsaved and the session lasts", () => {
    session.token = "t";
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    const asked = () => !page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    let unsaved = false;
    const off = askOnUnload(() => unsaved);
    expect(asked()).toBe(false);
    unsaved = true;
    expect(asked()).toBe(true);
    session.token = null;
    expect(asked()).toBe(false);
    session.token = "t";
    off();
    expect(asked()).toBe(false);
  });
});

// Review of system-30: Document Reading's write goes out in several calls; the browser asked before a reload in the
// middle of one, but signing out or changing the company left it half-written unasked.
describe("leaving while a write in several calls is on its way", () => {
  afterEach(() => {
    // An agreed leave is remembered for the page: taken back for the tests after this one.
    stayAfterAll();
    vi.unstubAllGlobals();
  });

  it("is asked about by a reload, a sign-out and a company change, until the write is done", () => {
    session.token = "t";
    const confirm = vi.fn(() => false);
    const page = Object.assign(new EventTarget(), { confirm });
    vi.stubGlobal("window", page);
    const asked = () => !page.dispatchEvent(new Event("beforeunload", { cancelable: true }));

    const off = askWhileWriting("document-reading-write");
    expect(asked()).toBe(true);
    expect(confirmLeaveApp()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);

    off();
    expect(asked()).toBe(false);
    expect(savingScreens.size).toBe(0);
    expect(confirmLeaveApp()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

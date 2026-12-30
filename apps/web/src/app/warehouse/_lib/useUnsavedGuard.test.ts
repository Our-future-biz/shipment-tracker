import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The guard's history steps in a stand-in browser: a history of entries, Back delivered a moment
// later as a popstate (as browsers do), and the question answered by the test.

interface Entry {
  state: Record<string, unknown> | null;
  url: string;
}

function standInBrowser() {
  const events = new EventTarget();
  const entries: Entry[] = [
    { state: null, url: "/list" },
    { state: null, url: "/plan" },
  ];
  let at = 1;
  const confirm = vi.fn(() => true);
  const window = {
    history: {
      get state() {
        return entries[at]!.state;
      },
      pushState(state: Record<string, unknown>, _title: string, url: string) {
        entries.splice(at + 1);
        entries.push({ state, url });
        at += 1;
      },
      replaceState(state: Record<string, unknown>, _title: string, url: string) {
        entries[at] = { state, url };
      },
      back() {
        setTimeout(() => {
          if (at === 0) return;
          at -= 1;
          events.dispatchEvent(new Event("popstate"));
        }, 0);
      },
    },
    location: {
      get href() {
        return entries[at]!.url;
      },
      origin: "https://app.test",
      search: "",
      get pathname() {
        return entries[at]!.url;
      },
    },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatch: events.dispatchEvent.bind(events),
    confirm,
  };
  return {
    window,
    confirm,
    addresses: () => entries.map((entry) => entry.url),
    /** The entry the browser shows: its address, and whether it is a guard's marker. */
    current: () => ({ url: entries[at]!.url, marked: !!entries[at]!.state?.__whUnsaved }),
  };
}

/** Until the popstate of a Back and every timer it schedules have run: fake timers, so a busy machine
 * cannot let the test look before the guard's own Back has landed. */
const settle = () => vi.runAllTimersAsync();

describe("the unsaved-changes guard and the Back button", () => {
  let browser: ReturnType<typeof standInBrowser>;
  let guardScreen: (screen: string) => () => void;
  let pastMarker: (write: () => void) => void;
  let leave: typeof import("@/lib/confirmLeave");
  let page: EventTarget;

  beforeEach(async () => {
    vi.useFakeTimers();
    browser = standInBrowser();
    vi.stubGlobal("window", browser.window);
    page = new EventTarget();
    vi.stubGlobal("document", page);
    // The guard keeps its flags in the module: a fresh one for every test.
    vi.resetModules();
    ({ guardScreen, pastMarker } = await import("@/hooks/useUnsavedGuard"));
    leave = await import("@/lib/confirmLeave");
  });
  /** A plain click on a link to `href`; says whether the link may go on. */
  const click = (href: string): boolean => {
    const link = { getAttribute: (name: string) => (name === "href" ? href : null), hasAttribute: () => false };
    const event = Object.assign(new Event("click", { cancelable: true }), { button: 0 });
    Object.defineProperty(event, "target", { value: { closest: () => link } });
    return page.dispatchEvent(event);
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks on Back after the screen was saved once and changed again", async () => {
    const saved = guardScreen("plan");
    expect(browser.current()).toEqual({ url: "/plan", marked: true });
    // Saved: the guard takes its marker off again, with a Back of its own.
    saved();
    await settle();
    expect(browser.current()).toEqual({ url: "/plan", marked: false });
    expect(browser.confirm).not.toHaveBeenCalled();

    // Changed again, then the user's Back: it is asked about, not taken for the guard's own.
    guardScreen("plan");
    expect(browser.current().marked).toBe(true);
    browser.confirm.mockReturnValueOnce(false);
    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(1);
    // "Stay": the marker is put back, the page is still the plan's.
    expect(browser.current()).toEqual({ url: "/plan", marked: true });
  });

  it("does not ask about its own Back while another screen is guarded, and asks on the next one", async () => {
    guardScreen("other");
    const saved = guardScreen("plan");
    saved();
    await settle();
    expect(browser.confirm).not.toHaveBeenCalled();
    expect(browser.current().marked).toBe(true);

    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(1);
  });

  it("is in the history once after it was left by a link or by the menu (LP30-0204)", async () => {
    for (const goes of [() => click("/list"), () => leave.confirmLeave("/list")]) {
      const before = browser.addresses().length;
      const left = guardScreen("plan");
      expect(goes()).toBe(true);
      // The next page is pushed while this one is still guarded, and then this one goes.
      browser.window.history.pushState({}, "", "/next");
      left();
      await settle();
      expect(browser.current()).toEqual({ url: "/next", marked: false });
      expect(browser.addresses()).toHaveLength(before + 1);
    }
  });

  it("leaves no step too many when another tab of the page is opened, or the list after a delete (MJ31-2737, 0476)", async () => {
    for (const next of ["/plan?tab=other", "/list"]) {
      const left = guardScreen("plan");
      if (next !== "/list") expect(leave.confirmLeave()).toBe(true);
      const asked = browser.confirm.mock.calls.length;
      const write = vi.fn(() => browser.window.history.replaceState({}, "", next));
      pastMarker(write);
      expect(write).not.toHaveBeenCalled();
      await settle();
      // The part with the changes goes once the address is another.
      left();
      await settle();
      expect(write).toHaveBeenCalledTimes(1);
      expect(browser.confirm).toHaveBeenCalledTimes(asked);
      expect(browser.current()).toEqual({ url: next, marked: false });
      browser.window.history.back();
      await settle();
      expect(browser.current().url).toBe("/list");
      browser.window.history.pushState({}, "", "/plan");
    }
    // With nothing unsaved it is written at once.
    const write = vi.fn();
    pastMarker(write);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("asks once for each Back, also where leaving loads another page (MJ31-2742)", async () => {
    guardScreen("plan");
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      browser.window.dispatch(event);
      return event.defaultPrevented;
    };
    browser.confirm.mockReturnValueOnce(false);
    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(1);
    // Stayed: closing the page asks as before.
    expect(unload()).toBe(true);

    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(2);
    expect(browser.current().url).toBe("/list");
    // Agreed: the browser does not ask in its own words on top.
    expect(unload()).toBe(false);
  });

  it("goes back once when the marker is being taken off already", async () => {
    const saved = guardScreen("plan");
    saved();
    pastMarker(() => browser.window.history.replaceState({}, "", "/plan?tab=other"));
    await settle();
    expect(browser.current()).toEqual({ url: "/plan?tab=other", marked: false });
  });

  it("guards again what was taken off only a moment ago (a save refused at once)", async () => {
    const saving = guardScreen("plan");
    saving();
    guardScreen("plan");
    await settle();
    expect(browser.current()).toEqual({ url: "/plan", marked: true });
    expect(browser.confirm).not.toHaveBeenCalled();
    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for a link to the page already open, and goes on guarding it", () => {
    guardScreen("plan");
    expect(click("/plan")).toBe(true);
    expect(browser.confirm).not.toHaveBeenCalled();
    browser.confirm.mockReturnValueOnce(false);
    expect(click("/list")).toBe(false);
  });

  it("lets the browser ask nothing more once the user agreed to sign out, and leaves the history alone", async () => {
    const left = guardScreen("plan");
    const unload = () => browser.window.dispatch(new Event("beforeunload", { cancelable: true }));
    expect(unload()).toBe(false);
    expect(leave.confirmLeaveApp()).toBe(true);
    expect(unload()).toBe(true);
    left();
    await settle();
    expect(browser.current()).toEqual({ url: "/plan", marked: true });
  });

  it("leaves on Back when the user agrees to lose the changes", async () => {
    guardScreen("plan");
    browser.window.history.back();
    await settle();
    expect(browser.confirm).toHaveBeenCalledTimes(1);
    expect(browser.current()).toEqual({ url: "/list", marked: false });
  });
});

// A drawer's forms (Accounts Receivable, Accounts Payable): guarded as one screen while any holds something typed,
// and the drawer closed by writing its address once the guard is off the history.
describe("the guard of a drawer's forms", () => {
  let browser: ReturnType<typeof standInBrowser>;
  let guards: typeof import("@/hooks/useUnsavedGuard");
  let leave: typeof import("@/lib/confirmLeave");

  beforeEach(async () => {
    vi.useFakeTimers();
    browser = standInBrowser();
    vi.stubGlobal("window", browser.window);
    vi.stubGlobal("document", new EventTarget());
    vi.resetModules();
    guards = await import("@/hooks/useUnsavedGuard");
    leave = await import("@/lib/confirmLeave");
    // The list with an invoice's drawer open.
    browser.window.history.replaceState({}, "", "/receivables?invoice=1");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("has the menu, the bell and the main search ask while a form holds something typed, once for two forms", async () => {
    const typed = guards.guardForms("receivable-drawer");
    expect(leave.somethingUnsaved()).toBe(false);
    typed.add("payment");
    typed.add("take-back");
    expect(leave.somethingUnsaved()).toBe(true);
    // One marker for the drawer, however many of its forms hold something.
    expect(browser.addresses()).toEqual(["/list", "/receivables?invoice=1", "/receivables?invoice=1"]);
    // One form saved: the other is still guarded.
    typed.delete("payment");
    browser.confirm.mockReturnValueOnce(false);
    expect(leave.confirmLeave("/shipments")).toBe(false);
    expect(browser.confirm).toHaveBeenCalledTimes(1);
    expect(leave.somethingUnsaved()).toBe(true);
    // The last one emptied: nothing is asked any more, and the marker is taken off.
    typed.delete("take-back");
    await settle();
    expect(leave.somethingUnsaved()).toBe(false);
    expect(browser.current()).toEqual({ url: "/receivables?invoice=1", marked: false });
    expect(leave.confirmLeave("/shipments")).toBe(true);
    expect(browser.confirm).toHaveBeenCalledTimes(1);
  });

  it("closes the drawer once its marker is off the history, so Back leaves the list instead of opening the drawer again", async () => {
    const typed = guards.guardForms("receivable-drawer");
    typed.add("payment");
    const close = vi.fn(() => browser.window.history.replaceState({}, "", "/receivables"));
    typed.letGo(close);
    expect(close).not.toHaveBeenCalled();
    await settle();
    expect(close).toHaveBeenCalledTimes(1);
    expect(browser.current()).toEqual({ url: "/receivables", marked: false });
    expect(leave.somethingUnsaved()).toBe(false);
    // The form goes with the drawer: nothing more happens.
    typed.delete("payment");
    await settle();
    expect(browser.current()).toEqual({ url: "/receivables", marked: false });
    browser.window.history.back();
    await settle();
    expect(browser.current().url).toBe("/list");
    expect(browser.confirm).not.toHaveBeenCalled();
  });

  it("closes at once when nothing is typed", () => {
    const close = vi.fn();
    guards.guardForms("payable-drawer").letGo(close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(browser.addresses()).toEqual(["/list", "/receivables?invoice=1"]);
  });
});

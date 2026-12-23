import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFocusOnOpen } from "./useFocusOnOpen";

describe("useFocusOnOpen", () => {
  const page = { activeElement: "body" };
  let frames: Map<number, () => void>;
  let hidden: boolean;

  beforeEach(() => {
    page.activeElement = "body";
    frames = new Map();
    hidden = false;
    let id = 0;
    vi.stubGlobal("document", page);
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (frames.set(++id, run), id));
    vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  });
  afterEach(() => vi.unstubAllGlobals());

  /** A new handle to the same field, as antd makes on each render. */
  const handle = () => ({ focus: () => void (hidden || (page.activeElement = "first")) });
  const frame = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach((run) => run());
  };
  const render = async (focus: ReturnType<typeof createFocusOnOpen>) => {
    focus.ref(null);
    focus.ref(handle());
    await Promise.resolve();
    frame();
  };

  it("gives the first field the cursor as soon as the dialog shows it", () => {
    const focus = createFocusOnOpen();
    hidden = true;
    focus.ref(handle());
    frame();
    expect(page.activeElement).toBe("body");
    hidden = false;
    frame();
    expect(page.activeElement).toBe("first");
  });

  it("leaves the cursor in another field when the dialog renders again (LP30-1711)", async () => {
    const focus = createFocusOnOpen();
    focus.ref(handle());
    frame();
    page.activeElement = "second";
    await render(focus);
    expect(page.activeElement).toBe("second");
    focus.afterOpenChange(true);
    await render(focus);
    expect(page.activeElement).toBe("second");
  });

  it("gives it again when a dialog kept mounted opens again", async () => {
    const focus = createFocusOnOpen();
    focus.ref(handle());
    frame();
    focus.afterOpenChange(true);
    focus.afterOpenChange(false);
    page.activeElement = "body";
    await render(focus);
    expect(page.activeElement).toBe("first");
  });

  it("gives it again to a field that went away and came back", async () => {
    const focus = createFocusOnOpen();
    focus.ref(handle());
    frame();
    focus.ref(null);
    await Promise.resolve();
    page.activeElement = "body";
    focus.ref(handle());
    frame();
    expect(page.activeElement).toBe("first");
  });

  it("gives it at the end of the opening when no frame could", () => {
    const focus = createFocusOnOpen();
    hidden = true;
    focus.ref(handle());
    for (let i = 0; i < 70; i++) frame();
    hidden = false;
    focus.afterOpenChange(true);
    expect(page.activeElement).toBe("first");
  });
});

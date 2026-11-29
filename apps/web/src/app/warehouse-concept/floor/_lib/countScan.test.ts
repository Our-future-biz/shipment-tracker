import { describe, expect, it } from "vitest";
import { ScanBurst } from "@/app/warehouse-concept/_lib/scanner";
import { countScanStep, heldScanWords, nothingFocused, type CountScanAction, type CountScanContext } from "./countScan";

// Review of system-26 (finding 9): on the stock count a scan while a button had the focus went to the
// Warehouse-wide listener, which opened the position - the label was never counted.

/** A key press as a handheld scanner sends it, with what the listener did to it. */
function key(k: string, timeStamp: number) {
  const e = { key: k, timeStamp, prevented: false, stopped: false, preventDefault: () => undefined, stopPropagation: () => undefined };
  e.preventDefault = () => void (e.prevented = true);
  e.stopPropagation = () => void (e.stopped = true);
  return e;
}

/** Feeds `value` + Enter, 5 ms apart, and answers each key's action and whether it was kept from the page. */
function scan(value: string, ctx: CountScanContext, burst = new ScanBurst(), gap = 5) {
  let t = 1000;
  return [...value.split(""), "Enter"].map((k) => {
    const e = key(k, (t += gap));
    const action = countScanStep(burst, e, ctx);
    return { k, action, kept: e.prevented && e.stopped };
  });
}

const free: CountScanContext = { editable: false, dialog: false, pending: null };

describe("a handheld scan on the stock count", () => {
  it("is read as the next label while no field has the focus, and no key of it reaches the focused button after the second", () => {
    const steps = scan("WCZ2026000123", free);
    expect(steps.at(-1)!.action).toEqual<CountScanAction>({ kind: "read", value: "WCZ2026000123" });
    // The first two keys cannot be told from typing yet; from the third on, and the Enter, the page never sees them.
    expect(steps.slice(0, 2).every((s) => !s.kept)).toBe(true);
    expect(steps.slice(2).every((s) => s.kept)).toBe(true);
    expect(steps.slice(0, -1).every((s) => s.action.kind === "none")).toBe(true);
  });

  it("is held, not read, while a label read before waits for its place", () => {
    const steps = scan("WCZ2026000124", { ...free, pending: "CZLCL0001" });
    const last = steps.at(-1)!;
    expect(last.action).toEqual<CountScanAction>({ kind: "held", value: "WCZ2026000124", pending: "CZLCL0001" });
    expect(last.kept).toBe(true);
    expect(heldScanWords({ value: "WCZ2026000124", pending: "CZLCL0001" })).toBe("Say where CZLCL0001 is first — WCZ2026000124 was not counted. Scan it again after.");
  });

  it("is left to the field that has the focus (the label box, the place box) and while the camera is open", () => {
    for (const ctx of [{ ...free, editable: true }, { ...free, dialog: true }]) {
      const steps = scan("WCZ2026000123", ctx);
      expect(steps.every((s) => s.action.kind === "none" && !s.kept)).toBe(true);
    }
  });

  it("leaves a person's slow typing and a lone Enter to the page", () => {
    const steps = scan("abcd", free, new ScanBurst(), 200);
    expect(steps.every((s) => s.action.kind === "none" && !s.kept)).toBe(true);
    const enter = key("Enter", 10);
    expect(countScanStep(new ScanBurst(), enter, free)).toEqual({ kind: "none" });
    expect(enter.prevented).toBe(false);
  });

  it("starts afresh after a field had the focus mid-burst", () => {
    const burst = new ScanBurst();
    let t = 0;
    for (const k of "WCZ") countScanStep(burst, key(k, (t += 5)), free);
    expect(burst.buffer).toBe("WCZ");
    countScanStep(burst, key("2", (t += 5)), { ...free, editable: true });
    expect(burst.buffer).toBe("");
  });
});

describe("nothingFocused", () => {
  it("is true when the focus fell back to the page", () => {
    const body = {};
    expect(nothingFocused(null, body)).toBe(true);
    expect(nothingFocused(body, body)).toBe(true);
    expect(nothingFocused({}, body)).toBe(false);
  });
});

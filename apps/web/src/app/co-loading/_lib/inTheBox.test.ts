import { describe, expect, it } from "vitest";
import type { BoxUtilization } from "./boxUtilization";
import { agentBoxGlance, checklistCount, insideOf, insideTabs, isInside, isSearched, masterJobGlance, screeningGlance, tabLabel } from "./inTheBox";
import { SAILING_TABS } from "./sailings";

const row = (shipmentId: string, loadState: string, more: object = {}) => ({ shipmentId, loadState, counted: true, dangerous: false, ...more }) as unknown as BoxUtilization["rows"][number];
const rows = [row("a", "booked", { notInHub: true }), row("b", "booked", { dangerous: true }), row("c", "in_hub"), row("d", "short_shipped", { dangerous: true }), row("e", "booked", { counted: false })];

describe("the filters inside a box (Council Outlay 19, K8)", () => {
  it("counts each mark; a cancelled shipment is under All only, short-shipped dangerous goods are not in the box", () => {
    expect(insideTabs(rows, null).map((t) => t.label)).toEqual(["All 5", "Booked 2", "In hub 1", "Loaded 0", "Short-shipped 1", "Not in the hub 1", "Dangerous 1"]);
    for (const tab of insideTabs(rows, null)) expect(tab.label.endsWith(` ${rows.filter((r) => isInside(r, tab.key === "all" ? null : tab.key)).length}`), tab.label).toBe(true);
    expect(isInside(undefined, "booked")).toBe(false);
  });

  it("offers Not in the hub only where it is not the same as Booked, or while it is picked", () => {
    const same = [row("a", "booked", { notInHub: true })];
    expect(insideTabs(same, null).some((t) => t.key === "missing")).toBe(false);
    expect(insideTabs(same, "missing").some((t) => t.key === "missing")).toBe(true);
    expect([insideOf("missing"), insideOf("everything"), insideOf(null)]).toEqual(["missing", null, null]);
  });

  it("offers the shipments without export MRN, in the words of the chip, only while there are any or while picked (C5)", () => {
    const box = [row("a", "booked", { exportMrn: "missing" }), row("b", "loaded", { exportMrn: "given" }), row("c", "short_shipped", { exportMrn: "missing" }), row("d", "booked")];
    expect(insideTabs(box, null).find((t) => t.key === "no_mrn")?.label).toBe("1 of 2 without export MRN");
    expect(box.filter((r) => isInside(r, "no_mrn")).map((r) => r.shipmentId)).toEqual(["a"]);
    expect(insideTabs(rows, null).some((t) => t.key === "no_mrn")).toBe(false);
    expect(insideTabs(rows, "no_mrn").find((t) => t.key === "no_mrn")?.label).toBe("Without export MRN 0");
  });

  it("searches the number and the three parties, whatever the case", () => {
    const s = { jobNumber: "CZLCL00000299", customer: "Acme", shipper: null, consignee: "Trade Praha" };
    expect([isSearched(s, " 0299 "), isSearched(s, "acme"), isSearched(s, "PRAHA"), isSearched(s, "x9"), isSearched(s, "  ")]).toEqual([true, true, true, false, true]);
  });
});

it("says on a tab what is inside, and nothing while it is not known (K11)", () => {
  const labels = (inside: Parameters<typeof tabLabel>[1]) => SAILING_TABS.map((t) => tabLabel(t, inside));
  expect(labels({ shipments: 12, checklist: { done: 4, of: 7 } })).toEqual(["Box utilization", "Linked shipments (12)", "Checklist and history (4/7)", "Earnings"]);
  expect(labels({ shipments: null, checklist: undefined })).toEqual(SAILING_TABS.map((t) => t.label));
  expect(labels({ shipments: 0, checklist: { done: 0, of: 0 } }).slice(1, 3)).toEqual(["Linked shipments (0)", "Checklist and history"]);
  expect(checklistCount({ done: 0, of: 6 })).toBe("0/6");
});

describe("the three cards in one row (K11)", () => {
  const job = (more: object = {}, shipments: object[] = []) => ({ masterJob: { id: "m", mczNumber: "MCZ1", changes: [], mismatches: [], ...more }, shipments }) as unknown as Parameters<typeof masterJobGlance>[0];
  it("says how the Master Job stands, what wants a look in amber", () => {
    expect(masterJobGlance(null, false)).toBeNull();
    expect(masterJobGlance(null, true)).toEqual({ text: "Could not be read", tone: "amber" });
    expect(masterJobGlance({ masterJob: null, shipments: [] } as never, false)).toEqual({ text: "None yet", tone: "slate" });
    expect(masterJobGlance(job({}, [{ place: "on" }, { place: "none", shortShipped: true }]), false)).toEqual({ text: "MCZ1", tone: "green" });
    expect(masterJobGlance(job({ mismatches: [{ label: "Vessel", masterJob: "A", sailing: "B" }] }, [{ place: "none" }, { place: "other" }]), false)).toEqual({ text: "MCZ1: differs from the sailing, 2 shipments not on it", tone: "amber" });
  });

  it("says first what the agent's box needs from us", () => {
    const box = (more: object = {}) => ({ shown: true, details: { containers: [] }, lacking: "", mczNumber: "MCZ1", changes: [], corrections: [], ...more });
    expect([agentBoxGlance(null, false), agentBoxGlance(box({ shown: false }), false)]).toEqual([null, null]);
    expect([box({ corrections: [1], lacking: "seal" }), box({ lacking: "seal" }), box({ changes: [1] }), box({ details: null }), box()].map((b) => agentBoxGlance(b, false)!.text)).toEqual(["1 correction to answer", "Needed before Departed: seal", "MCZ1 differs", "Nothing given yet", "Given"]);
  });

  it("never hides a match, nor a screening that could not be read", () => {
    const read = (more: object = {}) => ({ read: true, parties: [{}], unscreened: 0, hits: 0, ...more }) as unknown as Parameters<typeof screeningGlance>[0];
    expect(screeningGlance(read({ hits: 1, unscreened: 2 }), false, false)).toEqual({ text: "1 matched", tone: "red" });
    expect(screeningGlance(read({ read: false, hits: 1 }), false, false)!.tone).toBe("red");
    expect([screeningGlance(read({ read: false }), false, false), screeningGlance(null, true, false)].map((g) => g!.text)).toEqual(["Could not be read", "Could not be read"]);
    expect([screeningGlance(read({ unscreened: 2 }), false, false), screeningGlance(read(), false, false)].map((g) => g!.text)).toEqual(["2 not screened", "All screened"]);
    expect([screeningGlance(read({ parties: [] }), false, false), screeningGlance(null, false, true)]).toEqual([null, null]);
  });
});

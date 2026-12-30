import { describe, expect, it } from "vitest";
import { closeIssuesOf, liveSailingFacts, masterJobChanges, masterJobChangesText, overFill, planTotals } from "./containerPlan";
import { containerChanges, sealEntry, sealField } from "../_components/container/containerForm";
import { dangerousOffNeedsReason } from "../gate-log/_components/job/DangerousField";
import { keepWords } from "../gate-log/_components/job/HandoverKeep";
import { vgmSentWords } from "@/app/co-loading/_lib/masterJobVgm";

// Test Council, fix step 4, slice S5 - the web's words and small rules: the planned fill against the
// capacity (S5-08), a box's vessel and booking as its Master Job holds them now (S5-10), what holds the
// close (S5-05), the seal on the papers (S5-03), the dangerous-goods mark (S5-04), "VGM sent" (S5-Q4).

describe("a box past its planned fill (S5-08)", () => {
  // A 40' HC: 76.4 cbm inside, planned to 85 % = 64.9 cbm; 26,500 kg.
  const cap = { capacityCbm: 64.9, capacityKg: 26_500 };
  const inside = { insideCbm: 76.4, planningPct: 85 };
  const at = (cbm: number, kg = 10_000) => planTotals(cap, [{ pieces: 1, kg, cbm }]);

  it("says nothing within the plan", () => {
    expect(overFill(at(60), inside, "40' HC")).toBeNull();
  });

  it("is amber past the planned fill, and says what still fits - not 'over the capacity'", () => {
    expect(overFill(at(66), inside, "40' HC")).toEqual({ level: "planned", text: "Over the planned fill (85 % of 76.4 cbm) — 10.4 cbm still fit inside." });
  });

  it("is red past the inside volume, and past the weight", () => {
    expect(overFill(at(80), inside, "40' HC")).toEqual({ level: "over", text: "Over the capacity of a 40' HC — check before stuffing." });
    expect(overFill(at(40, 27_000), inside, "40' HC")).toMatchObject({ level: "over" });
    // No inside volume known for the type: as before.
    expect(overFill(at(66), {}, "")).toEqual({ level: "over", text: "Over the capacity of a container of this type — check before stuffing." });
  });
});

describe("a box made from a Master Job shows the vessel and booking as they are now (S5-10)", () => {
  // (These tests pinned vessel and booking only: the Master B/L follows the Master Job too, MJ30 fault 174.)
  const box = { vessel: "MSC ANNA", voyage: "123E", bookingNumber: "BKG-77", mblNumber: "MEDU1" };
  it("shows its own for a box made by hand, and while the Master Job cannot be read", () => {
    expect(liveSailingFacts(box)).toEqual({ ...box, changed: { vessel: false, booking: false, mbl: false } });
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: null } })).toMatchObject({ voyage: "123E", changed: { vessel: false } });
  });

  it("shows the Master Job's, and marks what the box was made with when it is another", () => {
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: { vessel: "MSC ANNA", voyage: "124E", bookingNumber: "BKG-77", masterBolNumber: "MEDU2" } } })).toEqual({ vessel: "MSC ANNA", voyage: "124E", bookingNumber: "BKG-77", mblNumber: "MEDU2", changed: { vessel: true, booking: false, mbl: true } });
    expect(liveSailingFacts({ ...box, fromMasterJob: { now: { vessel: "msc anna ", voyage: "123E", bookingNumber: "BKG-90" } } }).changed).toEqual({ vessel: false, booking: true, mbl: false });
  });
});

describe("what the Master Job changed after a box was made from it (MJ31 fault 75)", () => {
  const box = { dischargePort: "HAMBURG", carrier: "MSC", direction: "Unloading", gateOutAt: null };
  const now = { pod: "HAMBURG", shippingLine: "MSC", tradeDirection: "Import" };
  const changes = (more: Partial<typeof now>, here: Partial<Omit<typeof box, "gateOutAt">> & { gateOutAt?: string | null } = {}) => masterJobChanges({ ...box, ...here, fromMasterJob: { now: { ...now, ...more } } });

  it("is its Port of Discharge, carrier and direction, with what the box has", () => {
    expect(changes({})).toEqual([]);
    expect(changes({ pod: "hamburg ", shippingLine: "msc" })).toEqual([]);
    expect(changes({ pod: "ROTTERDAM", tradeDirection: "Export" })).toEqual([
      { key: "dischargePort", label: "Port of Discharge", masterJob: "ROTTERDAM", here: "HAMBURG" },
      { key: "direction", label: "Trade Direction", masterJob: "Export", here: "Import · stripping" },
    ]);
    expect(masterJobChangesText(changes({ pod: "ROTTERDAM", shippingLine: "MAERSK" }, { carrier: "" }))).toBe("Port of Discharge ROTTERDAM (here HAMBURG), Carrier MAERSK (here none)");
    expect(changes({ tradeDirection: "Export" }, { direction: "Loading" })).toEqual([]);
  });

  it("is nothing for what the Master Job does not say, once the box has gone out, and while it cannot be read", () => {
    expect(changes({ pod: "", shippingLine: " ", tradeDirection: "Domestic" })).toEqual([]);
    expect(changes({ pod: "ROTTERDAM" }, { gateOutAt: "2026-12-29T10:00:00Z" })).toEqual([]);
    expect(masterJobChanges({ ...box, fromMasterJob: { now: null } })).toEqual([]);
    expect(masterJobChanges(box)).toEqual([]);
  });
});

describe("what holds the close of an export box (S5-05)", () => {
  it("is the stuffed houses off the box's sailing: a planned one is named on the page and holds nothing", () => {
    const stuffed = "WCZ2: stuffed here, but booked on WEEK 52 — the box sails with WEEK 51";
    const planned = "WCZ3: planned here, but booked on WEEK 52 — the box sails with WEEK 51";
    expect(closeIssuesOf({ gateOutIssues: ["The VGM is not sent", stuffed], sailingIssues: [stuffed, planned] })).toEqual([stuffed]);
    expect(closeIssuesOf({ gateOutIssues: ["The VGM is not sent"] })).toEqual([]);
    // As the server names them, a shipment on the line that is not stuffed included (MJ30-2633).
    expect(closeIssuesOf({ gateOutIssues: [], sailingIssues: [planned], closeIssues: ["The line of master job MCZ1 also has WCZ2, not stuffed here"] })).toEqual(["The line of master job MCZ1 also has WCZ2, not stuffed here"]);
  });
});

describe("the seal field of a container (S5-03)", () => {
  const box = { direction: "Unloading", gateInAt: null, gateOutAt: null, customs: { t1Mrn: "", sealArrived: "", sealDiffers: false, unload: null } };
  it("is named the seal on the papers on an import box, so nobody corrects it to the seal on the door", () => {
    expect(sealField(box)).toEqual({ label: "Seal on the papers", locked: false });
    expect(sealField({ ...box, direction: "Loading" })).toEqual({ label: "Seal number", locked: false });
  });

  it("asks the reason once the box is gated in or its customs step is recorded, until it has gone out", () => {
    expect(sealField({ ...box, gateInAt: "2026-11-26T08:00:00Z" }).locked).toBe(true);
    expect(sealField({ ...box, customs: { ...box.customs, unload: { at: "x", by: "Eva", how: "officer", label: "", note: "" } } }).locked).toBe(true);
    expect(sealField({ ...box, gateInAt: "2026-11-26T08:00:00Z", gateOutAt: "2026-11-27T08:00:00Z" }).locked).toBe(false);
  });

  it("asks the reason on an export box from its close until it has gone out (MJ30-2625)", () => {
    const closed = { ...box, direction: "Loading", gateInAt: "x", closedAt: "2026-12-24T08:00:00Z" };
    expect(sealField(closed).locked).toBe(true);
    expect(sealField({ ...closed, closedAt: null }).locked).toBe(false);
    expect(sealField({ ...closed, gateOutAt: "2026-12-24T09:00:00Z" }).locked).toBe(false);
  });

  it("has no field for a seal the master job names, and an empty one while the seal must not be shown (MJ30-2571)", () => {
    const papers = { ...box, seal: "SECRET1", strippingStartedAt: null };
    expect(sealEntry(undefined)).toBe("shown");
    expect(sealEntry(papers)).toBe("hidden");
    expect(sealEntry({ ...papers, seal: "" })).toBe("shown");
    expect(sealEntry({ ...papers, fromMasterJob: { line: { sealNumber: "MJ1" } } })).toBe("masterJob");
    expect(sealEntry({ ...papers, fromMasterJob: { line: { sealNumber: "" } } })).toBe("hidden");
    expect(sealEntry({ ...papers, strippingStartedAt: "x" })).toBe("shown");
    // The customs step is over: nothing reads the master job's seal any more.
    expect(sealEntry({ ...papers, strippingStartedAt: "x", fromMasterJob: { line: { sealNumber: "MJ1" } } })).toBe("shown");
    expect(sealEntry({ ...papers, gateOutAt: "x", fromMasterJob: { line: { sealNumber: "MJ1" } } })).toBe("shown");
    expect(sealEntry({ ...papers, direction: "Loading" })).toBe("shown");
  });
});

describe("what a save of the container's form sends", () => {
  const opened = { number: "TEMU8200335", seal: "ZAV-2", note: "", pieces: null, weightKg: 100 };
  const form = { number: "TEMU8200335", seal: "ZAV-2", sealChangeReason: "", note: "", pieces: null, weightKg: 100 };

  it("leaves out what was not changed, the seal above all", () => {
    expect(containerChanges(opened, false, form)).toEqual({});
    expect(containerChanges(opened, false, { ...form, note: "call the driver", sealChangeReason: "nothing" })).toEqual({ note: "call the driver" });
    expect(containerChanges(opened, false, { ...form, weightKg: null })).toEqual({ weightKg: null });
  });

  it("sends a changed seal with the one the form was opened with, and its reason", () => {
    expect(containerChanges(opened, false, { ...form, seal: "NOVA-3" })).toEqual({ seal: "NOVA-3", expectedSeal: "ZAV-2" });
    expect(containerChanges(opened, false, { ...form, seal: "NOVA-3", sealChangeReason: "typed wrong" })).toEqual({ seal: "NOVA-3", expectedSeal: "ZAV-2", sealChangeReason: "typed wrong" });
    expect(containerChanges(opened, false, { ...form, seal: "" })).toEqual({ seal: "", expectedSeal: "ZAV-2" });
  });

  // Test run MJ31, fault 8.
  it("sends the reason of a changed number only with the change", () => {
    expect(containerChanges(opened, false, { ...form, number: "TEMU7150522", numberChangeReason: "typed wrong" })).toEqual({ number: "TEMU7150522", numberChangeReason: "typed wrong" });
    expect(containerChanges(opened, false, { ...form, numberChangeReason: "typed wrong" })).toEqual({});
  });

  it("takes a seal not shown and left empty as no change", () => {
    expect(containerChanges(opened, true, { ...form, seal: "" })).toEqual({});
    expect(containerChanges(opened, true, { ...form, seal: "PAP-9" })).toEqual({ seal: "PAP-9", expectedSeal: "ZAV-2" });
  });
});

describe("taking the dangerous-goods mark off (S5-04)", () => {
  it("asks a reason only on a record marked dangerous that belongs to a shipment", () => {
    expect(dangerousOffNeedsReason({ dangerousGoods: true, shipmentId: "s1" }, false)).toBe(true);
    expect(dangerousOffNeedsReason({ dangerousGoods: true, shipmentId: null }, false)).toBe(false);
    expect(dangerousOffNeedsReason({ dangerousGoods: null, shipmentId: "s1" }, false)).toBe(false);
    // Setting it is anyone's, at once.
    expect(dangerousOffNeedsReason({ dangerousGoods: false, shipmentId: "s1" }, true)).toBe(false);
  });
});

describe("how long a hand-over's driver details stay (Review 5, M3)", () => {
  const when = () => "28.11.2026 09:00";
  it("says the rule, a manager's keep-for-a-claim with who and why, or that they were removed", () => {
    expect(keepWords({}, when)).toMatch(/removed 12 months after the release - not while the job has an open claim, or a manager keeps them/);
    expect(keepWords({ keptForClaim: { by: "Petr", at: "x", reason: "Consignee disputes who took it" } }, when)).toBe("Kept for a claim: Consignee disputes who took it · Petr · 28.11.2026 09:00");
    expect(keepWords({ erasedAt: "x" }, when)).toMatch(/were removed 12 months after the release/);
  });
});

describe("VGM sent on the sailing's Master Job card (S5-Q4)", () => {
  const when = () => "26.11.2026 14:05";
  it("says the weight, who and when - or that it is not sent yet", () => {
    expect(vgmSentWords({ vgmSent: { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00Z" } }, when)).toBe("VGM sent 4,442 kg by Eva · 26.11.2026 14:05");
    expect(vgmSentWords({ vgmSent: null }, when)).toBe("VGM not sent yet");
  });
});

import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { bookingForm, bookingProblem, bookingRequest, moreLines, withPackages, type PackageForm } from "./agentBooking";
import { acceptChangeWords, cancelledOf, changedCargo, changeForm, changeLines, changeProblem, noAcceptWhy } from "./agentChange";
import { boxChanged, boxForm, waitsWords } from "./agentQueue";

const freight = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
const cargo: interfaces.ChangedCargo = { colli: 4, weightKg: 1200, volumeCbm: 5, packages: [], charges: [freight] };
const start: interfaces.AgentChangeStart = { jobNumber: "CZ1", shipper: "Tools", consignee: "Trade", bookingKind: "routed", cargo, waiting: null, closed: "" };
const pallet: PackageForm = { key: 0, pieces: 4, packageType: "Pallet(s)", lengthCm: 120, widthCm: 80, heightCm: 100, notStackable: true };

describe("the form of a change", () => {
  it("starts from what is agreed and sends nothing while nothing differs", () => {
    const form = changeForm(start);
    expect(changedCargo(form)).toEqual(cargo);
    expect(changeProblem("change", form, cargo, "")).toMatch(/Nothing is different/);
    expect(changeProblem("change", { ...form, colli: 6 }, cargo, "")).toBeNull();
    expect(changeProblem("change", { ...form, colli: null }, cargo, "")).toMatch(/colli/);
    expect(changeProblem("cancel", form, cargo, " ")).toMatch(/why/);
    expect(changeProblem("cancel", form, cargo, "Order withdrawn")).toBeNull();
  });

  it("says each difference with what it was", () => {
    expect(changeLines(cargo, { ...cargo, weightKg: 1300.5, charges: [{ ...freight, amount: 120 }] }).map((l) => l.what)).toEqual(["Weight", "Amounts"]);
    expect(changeLines(cargo, { ...cargo, weightKg: 1300.5 })).toEqual([{ what: "Weight", was: "1,200 kg", asked: "1,300.5 kg" }]);
    expect(changeLines(cargo, { ...cargo, colli: 5 })).toEqual([{ what: "Colli", was: "4", asked: "5" }]);
  });
});

describe("packages of a booking", () => {
  it("give the colli, and the volume once every size is there", () => {
    const form = bookingForm(null);
    expect(withPackages(form, [pallet])).toMatchObject({ colli: 4, volumeCbm: 3.84 });
    expect(withPackages({ ...form, volumeCbm: 7 }, [{ ...pallet, heightCm: null }])).toMatchObject({ colli: 4, volumeCbm: 7 });
    expect(withPackages({ ...form, colli: 9, volumeCbm: 7 }, [])).toMatchObject({ colli: 9, volumeCbm: 7 });
  });

  it("need their pieces, and all three sizes or none", () => {
    const form = { ...bookingForm(null), shipper: "Tools", consignee: "Trade", weightKg: 1200, volumeCbm: 5, dangerous: false };
    expect(bookingProblem(withPackages(form, [{ ...pallet, pieces: null }]), false)).toMatch(/pieces/);
    expect(bookingProblem(withPackages(form, [{ ...pallet, heightCm: null }]), false)).toMatch(/length, the width and the height/);
    expect(bookingRequest(withPackages(form, [pallet])).more?.packages).toEqual([{ pieces: 4, packageType: "Pallet(s)", lengthCm: 120, widthCm: 80, heightCm: 100, notStackable: true }]);
  });

  it("are told to our people with what else was said, and nothing for an older booking", () => {
    expect(moreLines(null)).toEqual([]);
    const [sent] = bookingRequest(withPackages(bookingForm(null), [pallet])).more!.packages;
    expect(moreLines({ packages: [sent!], incoterm: "FOB", readyOn: null, shipperContact: "", notifyParty: "", orderNumbers: "", remark: "Fragile" })).toEqual([
      ["Packages", "4 × Pallet(s) 120 × 80 × 100 cm, not stackable"],
      ["Incoterm", "FOB"],
      ["Remark", "Fragile"],
    ]);
  });
});

describe("our answer to a change", () => {
  const change = { jobNumber: "CZ1", kind: "change", was: cargo, asked: { ...cargo, colli: 6 }, money: false, byHand: false, sailing: { id: "s", name: "WEEK 2" } } as interfaces.AgentChangeToDecide;
  it("says what it does before it is done", () => {
    expect(acceptChangeWords(change)).toEqual(["The new figures are written into Cargo Details of CZ1. WEEK 2 counts them at once."]);
    expect(acceptChangeWords({ ...change, asked: { ...cargo, charges: [] }, money: true })).toEqual(["The agent's selling lines on Costs Breakdown of CZ1 get the new amounts."]);
    expect(acceptChangeWords({ ...change, kind: "cancel", asked: null }).join(" ")).toMatch(/set to Cancelled.*taken out of WEEK 2/);
  });
  it("is a manager's for amounts, and waits for lines our people entered", () => {
    expect(noAcceptWhy(change, false)).toBeNull();
    expect(noAcceptWhy({ ...change, money: true }, false)).toMatch(/manager/);
    expect(noAcceptWhy({ ...change, money: true }, true)).toBeNull();
    expect(noAcceptWhy({ ...change, byHand: true }, true)).toMatch(/6 colli, 1200 kg, 5 cbm/);
  });
});

it("a proposed box counts as corrected only when a field differs", () => {
  const box = { vessel: "MSC Anna", voyage: "1W", pol: "A", pod: "B", hub: "C", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };
  expect(boxChanged(box, boxForm(box))).toBe(false);
  expect(boxChanged(box, { ...boxForm(box), vessel: "MSC Anna " })).toBe(false);
  expect(boxChanged(box, { ...boxForm(box), containerCount: 2 })).toBe(true);
});

it("a request is late from the third day", () => {
  expect(waitsWords("2026-12-31", "2026-12-31")).toEqual({ text: "since today", late: false });
  expect(waitsWords("2026-12-30", "2026-12-31")).toEqual({ text: "for 1 day", late: false });
  expect(waitsWords("2026-12-28", "2026-12-31")).toEqual({ text: "for 3 days", late: true });
});

it("a booking is cancelled once we accepted that, not while it is only asked", () => {
  const of = (sourceId: string, kind: "cancel" | "change", status: "waiting" | "accepted") => ({ sourceId, kind, status });
  expect([...cancelledOf([of("a", "cancel", "accepted"), of("b", "cancel", "waiting"), of("c", "change", "accepted")])]).toEqual(["a"]);
});

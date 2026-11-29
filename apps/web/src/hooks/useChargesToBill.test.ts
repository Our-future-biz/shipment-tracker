import { describe, expect, it } from "vitest";
import { chargeRowState, chargesCardState, chargesSummary, chargeToAdd, isSetAsideHow, setAsideChoice, tariffNowCzk, toAcceptCount, withdrawnCount, type PositionCharges } from "./useChargesToBill";

describe("warehouse charges to bill", () => {
  it("counts what is still to add to the job's Selling", () => {
    const charge = (accepted: boolean) => ({ accepted: accepted ? { sellingId: "s", qty: 1, unitPrice: 1, amount: 1, currency: "CZK", addedAt: "" } : null }) as PositionCharges["charges"][number];
    const positions = [
      { movementId: "a", ref: "WCZ1", left: false, charges: [charge(true), charge(false)] },
      { movementId: "b", ref: "WCZ2", left: true, charges: [charge(false)] },
    ];
    expect(toAcceptCount(positions)).toBe(2);
    expect(toAcceptCount([])).toBe(0);
  });

  // Test Council S4-05: the card proposed what the job's Selling already held and could only add it.
  const row = (over: Partial<PositionCharges["charges"][number]> = {}) => ({ accepted: null, dismissed: null, sameCode: [], ...over }) as PositionCharges["charges"][number];
  const onSelling = { sellingId: "s", qty: 1, unitPrice: 1, amount: 1, currency: "CZK", addedAt: "" };
  const sameCode = [{ sellingId: "q", description: "CFS deconsolidation", amount: 1850, currency: "CZK" }];
  const dismissed = { how: "billed", reason: "on the quote's line", by: "Jana", at: "" };

  it("does not count a proposal set aside, or one whose charge code the job's Selling holds already", () => {
    expect(chargeToAdd(row())).toBe(true);
    expect(chargeToAdd(row({ dismissed }))).toBe(false);
    expect(chargeToAdd(row({ sameCode }))).toBe(false);
    expect(chargeToAdd(row({ accepted: onSelling }))).toBe(false);
    expect(toAcceptCount([{ movementId: "a", ref: "WCZ1", left: false, charges: [row(), row({ dismissed }), row({ sameCode }), row({ accepted: onSelling })] }])).toBe(1);
  });

  it("says what is left beside the card's title, and that it is read-only before the cut-over (S4-16)", () => {
    const of = (...charges: PositionCharges["charges"]) => [{ movementId: "a", ref: "WCZ1", left: false, charges }];
    expect(chargesSummary(of(row(), row({ dismissed })), true)).toBe("1 to add");
    expect(chargesSummary(of(row({ accepted: onSelling })), true)).toBe("all on the job’s Selling");
    expect(chargesSummary(of(row({ accepted: onSelling }), row({ sameCode })), true)).toBe("nothing left to add");
    expect(chargesSummary(of(row()), false)).toBe("read-only until the warehouse works in Warehouse Concept");
  });
});

// Review of system-26: a failed read showed nothing, as if there were nothing to bill.
describe("how the charges card shows", () => {
  const base = { allowed: true, shipmentId: "s1", isError: false, hasData: true, shown: 2 };
  it("lists the charges, and shows nothing while loading or with nothing to bill", () => {
    expect(chargesCardState(base)).toBe("list");
    expect(chargesCardState({ ...base, hasData: false, shown: 0 })).toBe("hidden");
    expect(chargesCardState({ ...base, shown: 0 })).toBe("hidden");
  });
  it("shows nothing for who may not open Warehouse Concept, or without a job", () => {
    expect(chargesCardState({ ...base, allowed: false, isError: true, hasData: false })).toBe("hidden");
    expect(chargesCardState({ ...base, shipmentId: null, isError: true, hasData: false })).toBe("hidden");
  });
  it("says the read failed (with Retry) when no answer is kept, and keeps a kept answer through a failed refetch", () => {
    expect(chargesCardState({ ...base, isError: true, hasData: false, shown: 0 })).toBe("error");
    expect(chargesCardState({ ...base, isError: true, hasData: true })).toBe("list");
  });
});

// Review of system-26: the server measures the difference against the days not set aside (withAccepted).
describe("what the tariff says an accepted charge comes to now", () => {
  const line = (amount: number) => ({ sellingId: "s", qty: 6, unitPrice: 100, amount, currency: "CZK", addedAt: "" });
  it("is the line plus the difference, not the whole storage", () => {
    // 4 days set aside, 6 billed at 100 (600 CZK); the storage grew to 12 days: 8 × 100 = 800, the whole storage 1,200.
    expect(tariffNowCzk({ accepted: line(600), differsByCzk: 200 })).toBe(800);
    expect(tariffNowCzk({ accepted: line(600), differsByCzk: -150.5 })).toBe(449.5);
  });
  it("is nothing while the line agrees, or before it is accepted", () => {
    expect(tariffNowCzk({ accepted: line(600), differsByCzk: null })).toBeNull();
    expect(tariffNowCzk({ accepted: null, differsByCzk: null })).toBeNull();
  });
});

// Review of system-26: "Not chargeable" was the default for everyone, and the server refuses it on a priced charge but for a manager.
describe("the choices of Not to add", () => {
  const priced = { amountCzk: 1200, sameCode: [] };
  it("offers Not chargeable on a priced charge to managers only, and defaults to Already billed for anybody else", () => {
    expect(setAsideChoice(priced, "user")).toEqual({ defaultHow: "billed", notChargeable: false });
    expect(setAsideChoice(priced, "warehouse")).toEqual({ defaultHow: "billed", notChargeable: false });
    for (const role of ["manager", "admin", "superadmin"]) expect(setAsideChoice(priced, role)).toEqual({ defaultHow: "not_chargeable", notChargeable: true });
  });
  it("lets anybody say not chargeable when there is no price, and defaults to Already billed when Selling holds the code", () => {
    expect(setAsideChoice({ amountCzk: null, sameCode: [] }, "user")).toEqual({ defaultHow: "not_chargeable", notChargeable: true });
    expect(setAsideChoice({ amountCzk: 0, sameCode: [] }, undefined)).toEqual({ defaultHow: "not_chargeable", notChargeable: true });
    expect(setAsideChoice({ amountCzk: 1200, sameCode: [{ sellingId: "q", description: "", amount: 1, currency: "CZK" }] }, "manager")).toEqual({ defaultHow: "billed", notChargeable: true });
  });
});

// A line on the job's Selling whose work was taken back since (a tally or a gate-out voided): nothing proposes it,
// and it still bills (the server's withdrawnCharge).
describe("a withdrawn charge", () => {
  const line = { sellingId: "s", qty: 1, unitPrice: 1850, amount: 1850, currency: "CZK", addedAt: "" };
  const row = (over: Partial<PositionCharges["charges"][number]> = {}) => ({ accepted: null, dismissed: null, sameCode: [], withdrawn: false, ...over }) as PositionCharges["charges"][number];
  const withdrawn = row({ accepted: line, withdrawn: true });

  it("is shown as withdrawn, never as on Selling as proposed, set aside or to add", () => {
    expect(chargeRowState(withdrawn)).toBe("withdrawn");
    expect(chargeRowState(row({ accepted: line }))).toBe("accepted");
    expect(chargeRowState(row({ dismissed: { how: "billed", reason: "on the quote", by: "Jana", at: "" } }))).toBe("dismissed");
    expect(chargeRowState(row())).toBe("open");
    expect(chargeToAdd(withdrawn)).toBe(false);
    expect(chargeToAdd({ ...withdrawn, accepted: null })).toBe(false);
  });

  it("is said beside the card's title, with where to change it", () => {
    const of = (...charges: PositionCharges["charges"]) => [{ movementId: "a", ref: "WCZ1", left: false, charges }];
    expect(withdrawnCount(of(withdrawn, row()))).toBe(1);
    expect(chargesSummary(of(withdrawn), true)).toBe("1 to change on Costs Breakdown");
    expect(chargesSummary(of(withdrawn, row()), true)).toBe("1 to add · 1 to change on Costs Breakdown");
    expect(chargesSummary(of(withdrawn, row({ accepted: line })), true)).toBe("all on the job’s Selling · 1 to change on Costs Breakdown");
    expect(chargesSummary(of(withdrawn), false)).toBe("read-only until the warehouse works in Warehouse Concept · 1 to change on Costs Breakdown");
  });
});

describe("how a proposal is set aside", () => {
  it("takes only the server's two words", () => {
    expect(isSetAsideHow("billed")).toBe(true);
    expect(isSetAsideHow("not_chargeable")).toBe(true);
    expect(isSetAsideHow("waived")).toBe(false);
    expect(isSetAsideHow(undefined)).toBe(false);
  });
});

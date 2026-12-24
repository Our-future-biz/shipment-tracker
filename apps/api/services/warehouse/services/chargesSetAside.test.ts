import { describe, expect, it } from "vitest";
import {
  chargeOfRef,
  chargeRef,
  chargesToBill,
  chargeToAdd,
  dismissalOf,
  dismissedEvent,
  dismissRefusal,
  proposedAgainEvent,
  sameCodeLines,
  strippedAtTally,
  withAccepted,
  type ChargeSource,
  type JobSellingLine,
  dismissDenied,
  daysSinceInvoice,
  linesTogether,
  type ChargeProposal,
  proposalToAdd,
  setAsideBefore,
  storageDaysSetAside,
  withdrawnCharge,
} from "./chargesToBill";

// Test Council S4-05: "Warehouse charges to bill" proposed what the job's Selling already held (the
// quote's CFS deconsolidation, storage typed by hand) and could only be added - billed twice, or
// "1 to add" for good. S4-07: a voided "Not arrived" tick cancelled the later "Received".
// Pure rules only (no database): beside the rules, so the plain test run includes it (the database cases are in tests/chargesToBill.test.ts).

const ID = "27e6061e-7274-4e4b-9807-f0d254018d38";
const event = (kind: string, at = "2026-11-20T09:00:00.000Z") => ({ kind, label: kind, at, by: "Eva" });
const source = (over: Partial<ChargeSource> = {}): ChargeSource => ({
  id: ID,
  ref: "WCZ2026000045",
  storage: { started: true, stopped: false, startDate: "2026-11-10", stopDate: "", freeDays: 7, chargeableDays: 0, wm: 4, dailyCzk: 120, estimatedCzk: 0 },
  events: [],
  ...over,
});
const storageOf = (days: number) => ({ ...source().storage, chargeableDays: days, wm: 10, dailyCzk: 220, estimatedCzk: days * 220 });
const selling = (over: Partial<JobSellingLine> = {}): JobSellingLine => ({ sellingId: "s1", category: "cfs_destination", description: "Destination CFS handling / deconsolidation", amount: 1850, currency: "CZK", ...over });

describe("what the job's Selling holds already", () => {
  const [stripping] = chargesToBill(source({ events: [event("tallyReceived")] }));

  it("is shown beside a proposal of the same charge code, which then is not counted as to add", () => {
    const row = withAccepted(stripping!, undefined, { others: [selling(), selling({ sellingId: "s2", category: "ocean_freight", description: "Ocean freight", amount: 900, currency: "EUR" })] });
    expect(row.sameCode).toEqual([{ sellingId: "s1", description: "Destination CFS handling / deconsolidation", amount: 1850, currency: "CZK" }]);
    expect(row.accepted).toBeNull();
    expect(chargeToAdd(row)).toBe(false);
  });

  it("matches a line typed by the charge's label as well as by its code, and nothing of another code", () => {
    // The catalogue's label of the code, as older lines hold it.
    const lines = [selling({ category: "cfs_storage" }), selling({ sellingId: "s2", category: "CFS / warehouse storage" }), selling({ sellingId: "s3", category: "handling" })];
    expect(sameCodeLines({ category: "cfs_storage" }, lines).map((l) => l.sellingId)).toEqual(["s1", "s2"]);
    expect(sameCodeLines({ category: "cfs_destination" }, [])).toEqual([]);
  });

  it("leaves a proposal with nothing of its code on the job to add, as before", () => {
    const row = withAccepted(stripping!, undefined, { others: [selling({ category: "handling" })] });
    expect(row).toMatchObject({ sameCode: [], dismissed: null });
    expect(chargeToAdd(row)).toBe(true);
    // The old two-argument call still answers a whole row.
    expect(withAccepted(stripping!, undefined)).toMatchObject({ accepted: null, differsByCzk: null, sameCode: [], dismissed: null });
  });
});

describe("a proposal set aside", () => {
  const at = "2026-11-21T08:00:00.000Z";

  it("needs how (already billed / not chargeable) and a reason", () => {
    expect(dismissRefusal({ how: "billed", reason: "on the quote's CFS line" })).toBeNull();
    expect(dismissRefusal({ how: "not_chargeable", reason: "agreed free of charge" })).toBeNull();
    expect(dismissRefusal({ how: "", reason: "on the quote's CFS line" })).toMatch(/already billed, or not chargeable/);
    expect(dismissRefusal({ how: "later", reason: "on the quote's CFS line" })).toMatch(/already billed, or not chargeable/);
    expect(dismissRefusal({ how: "billed", reason: " n/a " })).toMatch(/at least 5 characters/);
    expect(dismissRefusal({ how: "billed", reason: "x".repeat(501) })).toMatch(/500 characters/);
  });

  it("is logged with who and why, leaves the count, and comes back when proposed again", () => {
    const [stripping] = chargesToBill(source({ events: [event("tallyReceived")] }));
    const set = dismissedEvent(stripping!, "billed", " on the quote's CFS line ", at, "Jana");
    expect(set).toMatchObject({ kind: "chargeDismissed", label: "Charge to bill set aside: Stripping — already billed", by: "Jana", detail: "on the quote's CFS line", charge: "stripping", how: "billed", qty: 1 });
    const row = withAccepted(stripping!, undefined, { events: [event("tallyReceived"), set] });
    expect(row.dismissed).toEqual({ how: "billed", reason: "on the quote's CFS line", by: "Jana", at });
    expect(chargeToAdd(row)).toBe(false);

    const again = proposedAgainEvent(stripping!, "2026-11-22T08:00:00.000Z", "Jana");
    expect(again).toMatchObject({ kind: "chargeProposedAgain", label: "Charge to bill proposed again: Stripping", charge: "stripping" });
    expect(dismissalOf([set, again], stripping!)).toBeNull();
    // Set aside once more after that: the last word counts.
    expect(dismissalOf([set, again, dismissedEvent(stripping!, "not_chargeable", "goodwill", at, "Max")], stripping!)).toMatchObject({ how: "not_chargeable", by: "Max" });
  });

  it("is of its own charge only", () => {
    const [stripping, reweigh] = chargesToBill(source({ events: [event("tallyReceived"), event("reweighed")] }));
    const set = dismissedEvent(reweigh!, "not_chargeable", "our own check", at, "Jana");
    expect(dismissalOf([set], reweigh!)).not.toBeNull();
    expect(dismissalOf([set], stripping!)).toBeNull();
  });

  it("stands for storage only up to the days it was set aside at: more days are proposed again", () => {
    const [five] = chargesToBill(source({ storage: storageOf(5) }));
    const set = dismissedEvent(five!, "billed", "typed by hand for the live period", at, "Jana");
    expect(set.qty).toBe(5);
    expect(dismissalOf([set], five!)).not.toBeNull();
    const [eight] = chargesToBill(source({ storage: storageOf(8) }));
    expect(dismissalOf([set], eight!)).toBeNull();
    expect(chargeToAdd(withAccepted(eight!, undefined, { events: [set] }))).toBe(true);
  });

  it("says nothing on a line that is on the job's Selling: that line is the answer", () => {
    const [five] = chargesToBill(source({ storage: storageOf(5) }));
    const set = dismissedEvent(five!, "billed", "typed by hand", at, "Jana");
    const row = withAccepted(five!, { sellingId: "s9", qty: 5, unitPrice: 220, amount: 1100, currency: "CZK", addedAt: at }, { events: [set] });
    expect(row.dismissed).toBeNull();
    expect(chargeToAdd(row)).toBe(false);
  });
});

describe("the stripping charge and voided tallies (S4-07)", () => {
  it("is proposed for a house ticked Not arrived, voided, then ticked Received", () => {
    const events = [event("tallyNotArrived"), event("tallyVoided"), event("tallyReceived")];
    expect(strippedAtTally(events)).toBe(true);
    expect(chargesToBill(source({ events })).map((c) => c.key)).toEqual(["stripping"]);
  });

  it("is not proposed once the receiving tally itself is taken back, however often it was ticked", () => {
    expect(strippedAtTally([event("tallyReceived"), event("tallyVoided")])).toBe(false);
    expect(strippedAtTally([event("tallyReceived"), event("tallyVoided"), event("tallyNotArrived")])).toBe(false);
    expect(strippedAtTally([event("tallyReceived"), event("tallyVoided"), event("tallyReceived"), event("tallyVoided")])).toBe(false);
    expect(strippedAtTally([])).toBe(false);
    expect(chargesToBill(source({ events: [event("tallyReceived"), event("tallyVoided")] }))).toEqual([]);
  });

  it("is proposed once for a house received, voided and received again", () => {
    const got = chargesToBill(source({ events: [event("tallyReceived"), event("tallyVoided"), event("tallyReceived")] }));
    expect(got.map((c) => [c.key, c.qty])).toEqual([["stripping", 1]]);
  });
});

// Review of fix step 4, B-M3: 12 days set aside as "already billed"; next morning the card offered all 13 days
// to add, with no trace of the set-aside - one click billed 12 days twice.
describe("storage set aside, and the cargo stays on", () => {
  const at = "2026-12-01T08:00:00.000Z";
  const [twelve] = chargesToBill(source({ storage: storageOf(12) }));
  const set = dismissedEvent(twelve!, "billed", "on FV2026001234", at, "Eva");
  const [thirteen] = chargesToBill(source({ storage: storageOf(13) }));

  it("keeps the set-aside on the row and offers only the days since", () => {
    const row = withAccepted(thirteen!, undefined, { events: [set] });
    expect(row.dismissed).toBeNull();
    expect(row.setAsideBefore).toEqual({ how: "billed", reason: "on FV2026001234", by: "Eva", at, days: 12, moreDays: 1, moreAmountCzk: 220 });
    // Still for somebody to decide - the one day more.
    expect(chargeToAdd(row)).toBe(true);
    expect(storageDaysSetAside([set])).toBe(12);
  });

  it("adds the days since by default - never the same days twice - and every day only when asked", () => {
    const more = proposalToAdd(thirteen!, [set]);
    expect(more).toMatchObject({ key: "storage", ref: thirteen!.ref, qty: 1, unitPriceCzk: 220, amountCzk: 220 });
    expect(more.description).toBe(`${thirteen!.description} — the 1 day since 12 were set aside`);
    expect(proposalToAdd(thirteen!, [set], true)).toEqual(thirteen);
    // Nothing set aside, or set aside and proposed again: the whole storage, as before.
    expect(proposalToAdd(thirteen!, [])).toEqual(thirteen);
    expect(proposalToAdd(thirteen!, [set, proposedAgainEvent(twelve!, at, "Eva")])).toEqual(thirteen);
    expect(setAsideBefore([set, proposedAgainEvent(twelve!, at, "Eva")], thirteen!)).toBeNull();
  });

  it("has nothing lapsed while the days are those set aside, and for work that is no storage", () => {
    expect(setAsideBefore([set], twelve!)).toBeNull();
    expect(withAccepted(twelve!, undefined, { events: [set] })).toMatchObject({ dismissed: { how: "billed" }, setAsideBefore: null });
    const [reweigh] = chargesToBill(source({ events: [event("reweighed")] }));
    expect(setAsideBefore([dismissedEvent(reweigh!, "not_chargeable", "our own check", at, "Eva")], reweigh!)).toBeNull();
    expect(storageDaysSetAside([])).toBe(0);
  });

  it("measures the line added for the days since against those days, not the whole storage", () => {
    const line = (qty: number, amount: number) => ({ sellingId: "s1", qty, unitPrice: 220, amount, currency: "CZK", addedAt: at });
    // One day added beyond the 12 set aside: it agrees. Two days later it is short by two days.
    expect(withAccepted(thirteen!, line(1, 220), { events: [set] })).toMatchObject({ differsByCzk: null, setAsideBefore: null });
    const [fifteen] = chargesToBill(source({ storage: storageOf(15) }));
    expect(withAccepted(fifteen!, line(1, 220), { events: [set] }).differsByCzk).toBe(440);
    // Every day added after all: measured against the whole storage.
    expect(withAccepted(thirteen!, line(13, 2860), { events: [set] }).differsByCzk).toBeNull();
  });

  // Minor 5: "not chargeable" on priced storage gives money away - a manager's, as a waiver is.
  it("\"not chargeable\" on a priced charge is a manager's; \"already billed\", and unpriced work, are anybody's", () => {
    expect(dismissDenied(twelve!, "not_chargeable", false)).toBe("Storage: only a manager sets a priced charge aside as not chargeable — or say where it is billed already");
    expect(dismissDenied(twelve!, "not_chargeable", true)).toBeNull();
    expect(dismissDenied(twelve!, "billed", false)).toBeNull();
    const [reweigh] = chargesToBill(source({ events: [event("reweighed")] }));
    expect(dismissDenied(reweigh!, "not_chargeable", false)).toBeNull();
  });
});

// Review of fix step 4: a charge added to Selling dropped off the card when its work was voided, and went on billing.
describe("a line on Selling whose work was taken back", () => {
  const line = { ref: chargeRef(ID, "stripping"), sellingId: "s1", description: "Stripping / deconsolidation WCZ2026000045", qty: 1, unitPrice: 1500, amount: 1500, currency: "CZK", addedAt: "2026-11-20T10:00:00.000Z" };

  it("names its gate record and charge by its reference; a line no warehouse charge made names none", () => {
    expect(chargeOfRef(line.ref)).toEqual({ movementId: ID, key: "stripping" });
    expect(chargeOfRef(`warehouse:${ID.toUpperCase()}:storage`)).toEqual({ movementId: ID, key: "storage" });
    expect(chargeOfRef(`warehouse:${ID}:demurrage`)).toBeNull();
    expect(chargeOfRef("")).toBeNull();
  });

  it("stays on the card as the line it is, withdrawn - never to add - while a proposal is not", () => {
    const shown = withdrawnCharge("stripping", line);
    expect(shown).toMatchObject({ key: "stripping", ref: line.ref, label: "Stripping", category: "cfs_destination", unit: "position", qty: 1, unitPriceCzk: null, withdrawn: true, accepted: { sellingId: "s1", amount: 1500, currency: "CZK" } });
    expect(chargeToAdd(shown)).toBe(false);
    const [stripping] = chargesToBill(source({ events: [event("tallyReceived")] }));
    expect(withAccepted(stripping!, undefined).withdrawn).toBe(false);
    // The tally voided: nothing proposes the stripping any more.
    expect(chargesToBill(source({ events: [event("tallyReceived"), event("tallyVoided")] }))).toEqual([]);
  });
});

// Fault 95: storage on an issued invoice that grew could neither be changed nor topped up.
describe("storage that grew since its invoice", () => {
  const proposal = (qty: number): ChargeProposal => ({ key: "storage", ref: "warehouse:m:storage", label: "Storage", category: "cfs_storage", description: "Warehouse storage", qty, unit: "day", unitPriceCzk: 220, amountCzk: qty * 220, basis: "", running: true });
  const line = (qty: number, invoiced: boolean) => ({ sellingId: `s${qty}`, qty, unitPrice: 220, amount: qty * 220, currency: "CZK", addedAt: "2026-12-01T09:00:00.000Z", invoiced });

  it("offers the days no line bills yet, once the line is on an invoice", () => {
    expect(withAccepted(proposal(8), line(7, false))).toMatchObject({ differsByCzk: 220, moreDaysToAdd: null, accepted: { invoiced: false } });
    expect(withAccepted(proposal(8), line(7, true))).toMatchObject({ differsByCzk: 220, moreDaysToAdd: 1, accepted: { invoiced: true } });
    expect(withAccepted(proposal(7), line(7, true))).toMatchObject({ differsByCzk: null, moreDaysToAdd: null });
    expect(daysSinceInvoice(proposal(8), 1)).toMatchObject({ qty: 1, amountCzk: 220, description: "Warehouse storage — the 1 day not invoiced yet" });
  });

  it("counts both lines once the days have their own", () => {
    const both = linesTogether([line(7, true), line(1, false)]);
    expect(withAccepted(proposal(8), both)).toMatchObject({ differsByCzk: null, moreDaysToAdd: null, accepted: { sellingId: "s7", qty: 8, amount: 1760, invoiced: false } });
    expect(withAccepted(proposal(9), linesTogether([line(7, true), line(1, true)]))).toMatchObject({ moreDaysToAdd: 1 });
    expect(linesTogether([])).toBeUndefined();
  });
});

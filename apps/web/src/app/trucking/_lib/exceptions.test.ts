import { describe, expect, it } from "vitest";
import { chargeableWaitingBlocks, claimAgainstState, closeState, confirmState, decideManagerOnly, decideState, decisionChoices, decisionState, exceptionChip, exceptionDraftProblems, extraChangeProblem, haulierExtraProblem, isExceptionOpen, offersHaulierExtra, openExceptionText, secondManagerNote, waitingText } from "./exceptions";

describe("exception open / closed", () => {
  it("does not say a Ready to bill consignment waits for it", () => {
    expect(openExceptionText("DELIVERED")).toMatch(/keeps the consignment from Ready to bill/);
    expect(openExceptionText("READY_TO_BILL")).toMatch(/Ready to bill already and stays so/);
  });

  it("is open until decided and closed", () => {
    expect(isExceptionOpen({ decision: "PENDING", closedAt: null })).toBe(true);
    expect(isExceptionOpen({ decision: "ABSORB", closedAt: null })).toBe(true);
    expect(isExceptionOpen({ decision: "ABSORB", closedAt: "2026-10-15T10:00:00Z" })).toBe(false);
    expect(exceptionChip({ decision: "PENDING", closedAt: null, proposal: null }).label).toBe("Open");
    expect(exceptionChip({ decision: "CLAIM_HAULIER", closedAt: null, proposal: null }).label).toBe("Decided");
  });

  it("closes only when decided", () => {
    expect(closeState({ decision: "PENDING", closedAt: null, proposal: null })).toEqual({ allowed: false, reason: "Decide it first" });
    expect(closeState({ decision: "ABSORB", closedAt: null, proposal: null }).allowed).toBe(true);
    expect(closeState({ decision: "ABSORB", closedAt: "2026-10-15T10:00:00Z", proposal: null }).allowed).toBe(false);
  });

  it("is decided only once (the server refuses a second decision)", () => {
    expect(decideState({ decision: "PENDING", closedAt: null }).allowed).toBe(true);
    expect(decideState({ decision: "ABSORB", closedAt: null })).toEqual({ allowed: false, reason: "Already decided — close it, or record a new exception" });
    expect(decideState({ decision: "CLAIM_HAULIER", closedAt: null }).allowed).toBe(false);
    expect(decideState({ decision: "ABSORB", closedAt: "2026-10-15T10:00:00Z" })).toEqual({ allowed: false, reason: "Already closed" });
  });
});

describe("exception decisions per role", () => {
  it("offers a manager every decision and anyone else only absorbing", () => {
    expect(decisionChoices(true)).toEqual(["CHARGE_CUSTOMER", "CLAIM_HAULIER", "ABSORB"]);
    expect(decisionChoices(false)).toEqual(["ABSORB"]);
  });

  it("lets anyone absorb at no cost, a manager anything with an amount", () => {
    expect(decisionState("ABSORB", 0, false, "our fault").allowed).toBe(true);
    expect(decisionState("ABSORB", null, false, "our fault").allowed).toBe(true);
    expect(decisionState("ABSORB", 500, false, "our fault").allowed).toBe(false);
    expect(decisionState("CHARGE_CUSTOMER", 500, false, "waited").allowed).toBe(false);
    expect(decisionState("CHARGE_CUSTOMER", 500, true, "waited").allowed).toBe(true);
    expect(decisionState("ABSORB", 500, true, "goodwill").allowed).toBe(true);
  });

  it("needs an amount to charge or claim, and a reason", () => {
    expect(decisionState("CLAIM_HAULIER", 0, true, "broken pallet").reason).toBe("Enter the amount");
    expect(decisionState("CLAIM_HAULIER", 1200, true, "").reason).toBe("Give the reason");
    expect(decisionState("PENDING", 0, true, "x").allowed).toBe(false);
  });
});

describe("an exception with an amount, opened by a plain user (review of the fixes)", () => {
  it("is a manager's to decide: the dialog says so up front instead of a Save the server refuses", () => {
    expect(decideManagerOnly(false, 800)).toBe("Only a manager can decide an exception with an amount: ask a manager to decide it");
    expect(decideManagerOnly(false, 0)).toBeNull();
    expect(decideManagerOnly(false, null)).toBeNull();
    expect(decideManagerOnly(true, 800)).toBeNull();
  });
});

describe("new exception", () => {
  it("asks what each kind needs", () => {
    const base = { failedReason: null, description: "Consignee closed", pieces: null, waitingMinutes: null };
    expect(exceptionDraftProblems({ ...base, kind: "FAILED_DELIVERY" })).toEqual(["Say why the delivery failed"]);
    expect(exceptionDraftProblems({ ...base, kind: "FAILED_DELIVERY", failedReason: "CLOSED" })).toEqual([]);
    expect(exceptionDraftProblems({ ...base, kind: "WAITING_TIME" })).toEqual(["Enter the minutes waited"]);
    expect(exceptionDraftProblems({ ...base, kind: "DAMAGE" })).toEqual(["Enter the colli"]);
    expect(exceptionDraftProblems({ ...base, kind: "OTHER", description: "" })).toEqual(["Describe what happened"]);
  });

  it("charges waiting time per started 15 minutes beyond the free time", () => {
    expect(chargeableWaitingBlocks(30, 30)).toBe(0);
    expect(chargeableWaitingBlocks(31, 30)).toBe(1);
    expect(chargeableWaitingBlocks(75, 30)).toBe(3);
    expect(chargeableWaitingBlocks(150, 120)).toBe(2);
    expect(chargeableWaitingBlocks(null, 30)).toBe(0);
    expect(waitingText(75, 30)).toBe("75 min waited, 30 free → 3 × 15 min chargeable");
    expect(waitingText(20, 30)).toMatch(/nothing to charge/);
  });
});

describe("whom a claim goes against, said in the Decide dialog (Test Council S9-01)", () => {
  it("names the haulier and the trip the server will file the claim against", () => {
    expect(claimAgainstState({ target: { haulierName: "Bravo Trans", ref: "Trip LCZ2026000001", currency: "CZK" }, refusal: null })).toEqual({
      text: "Claim from Bravo Trans (trip LCZ2026000001), in CZK.",
      allowed: true,
    });
    expect(claimAgainstState({ target: { haulierName: "", ref: "The partner delivery of TCZ2026000007", currency: null }, refusal: null }).text).toBe(
      "Claim from the haulier (the partner delivery of TCZ2026000007).",
    );
  });

  it("says why a no-show's claim cannot be raised here once its haulier was swapped, and keeps Save off", () => {
    const refusal = "Bravo Trans did not come and its trip LCZ2026000001 is cancelled: it sends no invoice a claim could be taken off.";
    expect(claimAgainstState({ target: null, refusal })).toEqual({ text: refusal, allowed: false });
    expect(claimAgainstState({ target: null, refusal: null })).toEqual({ text: "Nothing to claim against", allowed: false });
  });

  // The exception carries it while it waits for its decision (no second request from the dialog); none once decided.
  it("never lets a claim be saved on an exception already decided", () => {
    expect(claimAgainstState(null)).toEqual({ text: "Already decided", allowed: false });
  });
});

describe("paying the haulier extra (Owl Council 3, R8)", () => {
  const trip = { kind: "FTL", status: "CONFIRMED", buy: { currency: "CZK" } };
  it("is offered to a manager for waiting and the like, on a priced full truck", () => {
    expect(offersHaulierExtra("WAITING_TIME", true, trip)).toBe(true);
    expect(offersHaulierExtra("WAITING_TIME", false, trip)).toBe(false);
    expect(offersHaulierExtra("DAMAGE", true, trip)).toBe(false);
    expect(offersHaulierExtra("WAITING_TIME", true, { ...trip, kind: "PICKUP_RUN" })).toBe(false);
    expect(offersHaulierExtra("WAITING_TIME", true, { ...trip, buy: null })).toBe(false);
    expect(haulierExtraProblem("CLAIM_HAULIER", 400)).toBe("A claim against the haulier and paying it extra do not go together");
    expect(haulierExtraProblem("CHARGE_CUSTOMER", 400)).toBeNull();
  });
});

// Test Council S11-06: a haulier's extra typed wrong is put right or taken back, with a reason.
describe("changing the haulier's extra", () => {
  it("needs another amount (0 takes it back) and a reason", () => {
    expect(extraChangeProblem(10_000, 10_000, "typo")).toBe("Type the amount the extra should be (0 takes it back)");
    expect(extraChangeProblem(10_000, 1_000, "")).toBe("Give a reason for the change");
    expect(extraChangeProblem(10_000, 1_000, "Typed a zero too many")).toBeNull();
    expect(extraChangeProblem(10_000, null, "The haulier waived it")).toBeNull();
    expect(extraChangeProblem(10_000, -5, "x y z")).toBe("The haulier's extra cannot be negative");
  });
});

// Owl Council 4, K21: absorbing a cost or paying a haulier extra above 2,000 CZK takes a second manager.
describe("a decision that waits for a second manager", () => {
  const proposal = { at: "2026-12-18T10:00:00Z", by: "Jana", byUserId: "u1", text: "absorbed 5000 CZK", reason: "Agreed" };

  it("is said on the card, and it is not closed before", () => {
    expect(exceptionChip({ decision: "PENDING", closedAt: null, proposal }).label).toBe("Waits for a second manager");
    expect(closeState({ decision: "PENDING", closedAt: null, proposal })).toEqual({ allowed: false, reason: "A second manager confirms the decision first" });
  });

  it("is confirmed by another manager, never by who decided it; a superadmin may", () => {
    expect(confirmState(proposal, { id: "u2", role: "user" }, false).allowed).toBe(false);
    expect(confirmState(proposal, { id: "u1", role: "manager" }, true).reason).toMatch(/another manager confirms it/);
    expect(confirmState(proposal, { id: "u2", role: "manager" }, true).allowed).toBe(true);
    expect(confirmState(proposal, { id: "u1", role: "superadmin" }, true).allowed).toBe(true);
  });

  it("is said before the save above the server's limit, and for any EUR amount (the day's rate is the server's)", () => {
    expect(secondManagerNote([{ amount: 2000, currency: "CZK" }, { amount: null, currency: "EUR" }], 2000)).toBeNull();
    expect(secondManagerNote([{ amount: 2001, currency: "CZK" }], 2000)).toMatch(/2,000 CZK waits for a second manager/);
    expect(secondManagerNote([{ amount: 50, currency: "EUR" }], 2000)).not.toBeNull();
    // The number is the server's, not one written here.
    expect(secondManagerNote([{ amount: 2001, currency: "CZK" }], 5000)).toBeNull();
    expect(secondManagerNote([{ amount: 5001, currency: "CZK" }], 5000)).toMatch(/5,000 CZK/);
  });

  it("is not said to a superadmin, whose decision is booked at once", () => {
    expect(secondManagerNote([{ amount: 9000, currency: "CZK" }, { amount: 50, currency: "EUR" }], null)).toBeNull();
  });

  it("the haulier's extra sent as it is takes a waiting raise back", () => {
    expect(extraChangeProblem(500, 500, "Typed wrong")).not.toBeNull();
    expect(extraChangeProblem(500, 500, "Typed wrong", true)).toBeNull();
  });
});

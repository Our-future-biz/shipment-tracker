import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const claimsFor = vi.fn();
const trips = vi.fn(async (): Promise<unknown[]> => []);
const legs = vi.fn(async (): Promise<unknown[]> => []);
const states = vi.fn(async (): Promise<{ claims: unknown[] }> => ({ claims: [] }));
vi.mock("~encore/clients", () => ({ shipments: { _internalTruckingClaimStates: (...a: unknown[]) => states(...(a as [])) } }));
vi.mock("../repositories/exception.repository", () => ({ exceptionRepository: { claimsFor: (...a: unknown[]) => claimsFor(...a) } }));
vi.mock("../repositories/trip.repository", () => ({ tripRepository: { findMany: () => trips() } }));
vi.mock("../repositories/leg.repository", () => ({ legRepository: { findMany: () => legs() } }));

const { exceptionClaims, CLAIMS_UNREADABLE } = await import("../lib/haulierClaims");

beforeEach(() => {
  vi.clearAllMocks();
  states.mockResolvedValue({ claims: [] });
});

const claim = (over: Record<string, unknown>) => ({ targetKind: "TRIP", targetId: "t1", amount: 500, currency: "CZK", exceptionId: "e1", filed: false, ...over });
const state = (over: Record<string, unknown>) => ({ truckingExceptionId: "e1", claimId: "c1", shipmentId: "s1", status: "open", claimAmount: 500, claimCurrency: "CZK", deleted: false, ...over });

describe("claims against a haulier decided before they went to the claims file", () => {
  it("sums the company's CLAIM_HAULIER amounts per target of the same kind, taken off as before", async () => {
    claimsFor.mockResolvedValueOnce([
      claim({ exceptionId: "e1" }),
      claim({ amount: 250, exceptionId: "e2" }),
      claim({ targetKind: "PARTNER_LEG", targetId: "l1", amount: 90, exceptionId: "e3" }),
      // A trip claim never counts for a partner leg that happens to share the id.
      claim({ targetId: "l1", amount: 999, exceptionId: "e4" }),
    ]);
    const claimed = await exceptionClaims.claimsFor("company-1", [
      { kind: "TRIP", id: "t1" },
      { kind: "PARTNER_LEG", id: "l1" },
      { kind: "TRIP", id: "t2" },
    ]);
    expect(claimsFor).toHaveBeenCalledWith("company-1", ["t1", "l1", "t2"]);
    expect(Object.fromEntries(claimed)).toEqual({ t1: { accepted: 750, open: 0 }, l1: { accepted: 90, open: 0 } });
    // Nothing filed: the claims files are not asked.
    expect(states).not.toHaveBeenCalled();
  });

  it("sums only the claims in the target's buy currency, never CZK into a EUR price (C15)", async () => {
    trips.mockResolvedValueOnce([{ id: "t1", buy: { currency: "EUR" } }]);
    legs.mockResolvedValueOnce([{ id: "l1", buy: { currency: "CZK" } }]);
    claimsFor.mockResolvedValueOnce([
      claim({ amount: 2000, currency: "CZK", exceptionId: "e1" }),
      claim({ amount: 80.1, currency: "EUR", exceptionId: "e2" }),
      claim({ amount: 0.2, currency: "EUR", exceptionId: "e3" }),
      claim({ targetKind: "PARTNER_LEG", targetId: "l1", amount: 90, currency: "CZK", exceptionId: "e4" }),
    ]);
    const claimed = await exceptionClaims.claimsFor("company-1", [
      { kind: "TRIP", id: "t1" },
      { kind: "PARTNER_LEG", id: "l1" },
    ]);
    expect(Object.fromEntries(claimed)).toEqual({ t1: { accepted: 80.3, open: 0 }, l1: { accepted: 90, open: 0 } });
  });

  it("reads nothing more for targets without a claim", async () => {
    claimsFor.mockResolvedValueOnce([]);
    expect((await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }])).size).toBe(0);
    expect(trips).not.toHaveBeenCalled();
    expect(states).not.toHaveBeenCalled();
  });
});

describe("claims in the job's claims file (Owl Council 3, D15)", () => {
  it("count by where they stand there: open waits, accepted is taken off, rejected, withdrawn and deleted leave the full price", async () => {
    claimsFor.mockResolvedValueOnce([
      claim({ exceptionId: "open", filed: true, amount: 100 }),
      claim({ exceptionId: "accepted", filed: true, amount: 200 }),
      claim({ exceptionId: "rejected", filed: true, amount: 300 }),
      claim({ exceptionId: "withdrawn", filed: true, amount: 400 }),
      claim({ exceptionId: "deleted", filed: true, amount: 500 }),
    ]);
    states.mockResolvedValueOnce({
      claims: [
        state({ truckingExceptionId: "open", claimAmount: 100 }),
        state({ truckingExceptionId: "accepted", status: "accepted", claimAmount: 200 }),
        state({ truckingExceptionId: "rejected", status: "rejected", claimAmount: 300 }),
        state({ truckingExceptionId: "withdrawn", status: "withdrawn", claimAmount: 400 }),
        state({ truckingExceptionId: "deleted", status: "open", claimAmount: 500, deleted: true }),
      ],
    });
    const claimed = await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }]);
    expect(states).toHaveBeenCalledWith({ exceptionIds: ["open", "accepted", "rejected", "withdrawn", "deleted"] });
    // What was given up there (300 + 400 + 500) is said: the invoice then waits for a manager (Test Council S7-02).
    expect(claimed.get("t1")).toEqual({ accepted: 200, open: 100, givenUp: 1200 });
  });

  it("says a claim given up in the claims file even when it is the trip's only one, and nothing for one raised there (S7-02)", async () => {
    claimsFor.mockResolvedValueOnce([claim({ exceptionId: "e1", filed: true, amount: 2500 }), claim({ targetId: "t2", exceptionId: "e2", filed: true, amount: 800 })]);
    states.mockResolvedValueOnce({ claims: [state({ truckingExceptionId: "e1", status: "withdrawn", claimAmount: 2500 }), state({ truckingExceptionId: "e2", status: "accepted", claimAmount: 900 })] });
    const claimed = await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }, { kind: "TRIP", id: "t2" }]);
    expect(claimed.get("t1")).toEqual({ accepted: 0, open: 0, givenUp: 2500 });
    expect(claimed.get("t2")).toEqual({ accepted: 900, open: 0 });
  });

  // Review of system-26: the claims file did not say who gave a claim up, so that manager could approve the full payment.
  it("names the managers who gave the claims up there - withdrew, deleted or lowered them - each once", async () => {
    claimsFor.mockResolvedValueOnce([
      claim({ exceptionId: "e1", filed: true, amount: 2500 }),
      claim({ exceptionId: "e2", filed: true, amount: 800 }),
      claim({ exceptionId: "e3", filed: true, amount: 300 }),
      claim({ targetId: "t2", exceptionId: "e4", filed: true, amount: 100 }),
    ]);
    states.mockResolvedValueOnce({
      claims: [
        state({ truckingExceptionId: "e1", status: "withdrawn", claimAmount: 2500, decisionByUserId: "m1" }),
        state({ truckingExceptionId: "e2", status: "accepted", claimAmount: 500, decisionByUserId: "m2" }),
        state({ truckingExceptionId: "e3", deleted: true, decisionByUserId: "m1" }),
        // Given up before who did it was kept: nobody is named.
        state({ truckingExceptionId: "e4", status: "rejected", claimAmount: 100, decisionByUserId: null }),
      ],
    });
    const claimed = await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }, { kind: "TRIP", id: "t2" }]);
    expect(claimed.get("t1")).toEqual({ accepted: 500, open: 0, givenUp: 3100, givenUpBy: ["m1", "m2"] });
    expect(claimed.get("t2")).toEqual({ accepted: 0, open: 0, givenUp: 100 });
  });

  it("takes the amount the claims file has now (what the haulier accepted), and waits for one not filed there yet", async () => {
    claimsFor.mockResolvedValueOnce([claim({ exceptionId: "e1", filed: true, amount: 5000 }), claim({ exceptionId: "e2", filed: true, amount: 700 })]);
    states.mockResolvedValueOnce({ claims: [state({ truckingExceptionId: "e1", status: "accepted", claimAmount: 3000 })] });
    expect((await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }])).get("t1")).toEqual({ accepted: 3000, open: 700, givenUp: 2000 });
  });

  it("waits for a claim the file puts in another currency than the price's, until it is put right there", async () => {
    trips.mockResolvedValueOnce([{ id: "t1", buy: { currency: "CZK" } }]);
    claimsFor.mockResolvedValueOnce([claim({ exceptionId: "e1", filed: true, amount: 5000 })]);
    states.mockResolvedValueOnce({ claims: [state({ truckingExceptionId: "e1", status: "accepted", claimAmount: 200, claimCurrency: "EUR" })] });
    expect((await exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }])).get("t1")).toEqual({ accepted: 0, open: 5000 });
  });

  it("is unavailable when the claims files cannot be read: never matched as if there were no claims", async () => {
    claimsFor.mockResolvedValueOnce([claim({ exceptionId: "e1", filed: true })]);
    states.mockRejectedValueOnce(new Error("shipments down"));
    await expect(exceptionClaims.claimsFor("company-1", [{ kind: "TRIP", id: "t1" }])).rejects.toMatchObject({ code: "unavailable", message: CLAIMS_UNREADABLE });
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import {
  cleanHaulierPodWord,
  cleanPodCheck,
  HUB_NOTED_DAMAGE,
  POD_ALREADY_CHECKED,
  POD_NOT_IN,
  POD_TO_CHECK,
  podCheckRefusal,
  podRemarksException,
} from "../lib/consignmentRules";
import { consignmentSignals, type SignalFacts } from "../lib/consignmentSignals";
import { podHolds } from "../lib/haulierInvoiceRules";

/** What the Consignments list says under Needs attention: the signals' texts. */
const attentionReasons = (c: SignalFacts, today: string, now: Date, holidays: readonly string[] = []) => consignmentSignals(c, { today, now, holidays }).map((s) => s.text);

// Owl Council 3, R9 · C2 and D12: our team's check of a POD, the haulier's own word on its upload, and
// what a haulier's payment waits for. Pure rules.

describe("our team's check of a POD", () => {
  it("is clean, or with remarks: what they are about and what the POD says", () => {
    expect(cleanPodCheck({ condition: "CLEAN", remarks: "ignored" })).toEqual({ condition: "CLEAN", remarkKind: null, remarks: "" });
    expect(cleanPodCheck({ condition: "REMARKS", remarkKind: "SHORTAGE", remarks: "  1 pallet missing  " })).toEqual({ condition: "REMARKS", remarkKind: "SHORTAGE", remarks: "1 pallet missing" });
    for (const bad of [undefined, {}, { condition: "OK" }, { condition: "REMARKS", remarks: "Wet" }, { condition: "REMARKS", remarkKind: "LATE", remarks: "Wet pallets" }, { condition: "REMARKS", remarkKind: "OTHER", remarks: "ab" }, { condition: "REMARKS", remarkKind: "OTHER", remarks: "x".repeat(1001) }]) {
      expect(() => cleanPodCheck(bad)).toThrow();
    }
  });

  it("needs a POD that is in and not checked yet; a clean one does not fit damage our warehouse noted", () => {
    const clean = cleanPodCheck({ condition: "CLEAN" });
    const remarks = cleanPodCheck({ condition: "REMARKS", remarkKind: "DAMAGE", remarks: "Torn wrap" });
    const now = new Date();
    expect(podCheckRefusal({ podReceivedAt: null, podCheckedAt: null, cancelledAt: null }, clean, false)).toBe(POD_NOT_IN);
    expect(podCheckRefusal({ podReceivedAt: now, podCheckedAt: now, cancelledAt: null }, clean, false)).toBe(POD_ALREADY_CHECKED);
    expect(podCheckRefusal({ podReceivedAt: now, podCheckedAt: null, cancelledAt: now }, clean, false)).toBe("The consignment is cancelled");
    expect(podCheckRefusal({ podReceivedAt: now, podCheckedAt: null, cancelledAt: null }, clean, true)).toBe(HUB_NOTED_DAMAGE);
    expect(podCheckRefusal({ podReceivedAt: now, podCheckedAt: null, cancelledAt: null }, remarks, true)).toBeNull();
    expect(podCheckRefusal({ podReceivedAt: now, podCheckedAt: null, cancelledAt: null }, clean, false)).toBeNull();
  });

  it("with remarks opens an exception of their kind that says what the POD says", () => {
    expect(podRemarksException(cleanPodCheck({ condition: "REMARKS", remarkKind: "DAMAGE", remarks: "Torn wrap" }))).toEqual({ kind: "DAMAGE", description: "Remarks on the POD: Torn wrap" });
  });

  it("a POD in and not checked needs attention; a caller that passes no check says nothing of it", () => {
    const facts = (over: Partial<SignalFacts>): SignalFacts => ({
      cancelledAt: null, orderSentAt: new Date(), confirmedAt: new Date(), pickedUpAt: new Date(), deliveredAt: new Date(), podReceivedAt: new Date(), readyToBillAt: null,
      status: "POD_RECEIVED", pickupDate: "2026-10-14", promisedDate: "2026-10-15", belowFloor: false, marginApproved: false, marginCzk: 1000, tripRejectedAt: null, ...over,
    });
    const now = new Date("2026-10-15T10:00:00Z");
    expect(attentionReasons(facts({ podCheckedAt: null }), "2026-10-15", now)).toContain(POD_TO_CHECK);
    expect(attentionReasons(facts({ podCheckedAt: new Date() }), "2026-10-15", now)).not.toContain(POD_TO_CHECK);
    expect(attentionReasons(facts({}), "2026-10-15", now)).not.toContain(POD_TO_CHECK);
  });
});

describe("the haulier's word on its POD", () => {
  it("is clean, or with remarks in a few words - in Czech and English when it is missing", () => {
    expect(cleanHaulierPodWord("CLEAN", "x")).toEqual({ condition: "CLEAN", remarks: "" });
    expect(cleanHaulierPodWord("REMARKS", " Box dented ")).toEqual({ condition: "REMARKS", remarks: "Box dented" });
    expect(() => cleanHaulierPodWord(undefined, "")).toThrow(/Say whether the CMR \/ delivery note has remarks \/ Uveďte/);
    expect(() => cleanHaulierPodWord("REMARKS", "no")).toThrow(/Write the remarks/);
  });
});

describe("what a haulier's payment waits for", () => {
  it("names each consignment whose POD is not in or not checked, or has an exception open", () => {
    const at = new Date();
    expect(
      podHolds([
        { ref: "TCZ2026000002", podReceivedAt: at, podCheckedAt: null, openExceptions: 0 },
        { ref: "TCZ2026000001", podReceivedAt: null, podCheckedAt: null, openExceptions: 2 },
        { ref: "TCZ2026000003", podReceivedAt: at, podCheckedAt: at, openExceptions: 0 },
      ]),
    ).toEqual([
      "TCZ2026000001: no POD is in yet: a manager must approve the payment",
      "TCZ2026000001: a delivery exception is open: a manager must approve the payment",
      "TCZ2026000002: our team has not checked the POD yet: a manager must approve the payment",
    ]);
    expect(podHolds([])).toEqual([]);
  });
});

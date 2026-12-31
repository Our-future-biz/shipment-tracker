import { describe, expect, it, vi } from "vitest";

// The labelled keys come from libs that reach lib/personPick, which loads encore.dev/api.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { HISTORY_RECORD_MAX, HISTORY_VALUE_MAX, absenceCoverSaves, historyEntry, historyLabel, historyLimit, historyValue } from "../lib/shipmentHistory";
import { TRACKING_KINDS } from "../lib/trackingEvents";

// A job's history as a manager reads it: the app's own entries labelled, a field of the job by its key.

describe("a history entry's label", () => {
  it("is the app's own for what it writes under its own keys", () => {
    expect(historyLabel("claimStatus")).toBe("Claim status");
    expect(historyLabel("claimDeleted")).toBe("Claim deleted");
    expect(historyLabel("quoteLineReplacedByTrucking")).toBe("Quote line replaced by Trucking");
    expect(historyLabel("handOver")).toBe("Handed over by a manager");
    expect(historyLabel("deletedAt")).toBe("Shipment deleted");
    expect(historyLabel("sentAgain")).toBe("Sent again to the other modules");
    expect(historyLabel("absenceCover")).toBe("Holiday Cover while away");
    expect(historyLabel("documentReview")).toBe("Customs' review of a document");
    expect(historyLabel("documentReplaced")).toBe("Approved document replaced");
    expect(historyLabel("documentDeleted")).toBe("Approved document deleted");
    expect(historyLabel("customsStatusByDocuments")).toBe("Customs Status, following the documents");
    expect(historyLabel("task:pod")).toBe("Task tick taken back: pod");
    expect(historyLabel("task:pod", "taken back: wrong job")).toBe("Task tick taken back: pod");
    expect(historyLabel("task:exp_vgm_filed", "ticked: VGM marked as sent on MCZ1")).toBe("Task ticked: exp_vgm_filed");
    expect(historyLabel("trackingEvent:hold")).toBe(`Tracking event: ${TRACKING_KINDS.hold.label}`);
    expect(historyLabel("trackingEvent:no_longer_a_kind")).toBe("Tracking event: no_longer_a_kind");
  });

  it("is none for a field of the job: the web labels it", () => {
    expect(historyLabel("estimatedArrival")).toBeNull();
    expect(historyLabel("claim")).toBeNull();
  });
});

describe("a history entry", () => {
  it("carries who by name and e-mail, and a long value cut", () => {
    const long = "x".repeat(HISTORY_VALUE_MAX + 5);
    const row = { id: "a1", userId: "u1", field: "remeasurementAccepted", oldValue: long, newValue: null, changedAt: new Date("2026-11-18T10:00:00Z") };
    expect(historyEntry(row, new Map([["u1", { name: "Eva", email: "eva@firma.cz" }]]))).toEqual({
      id: "a1",
      field: "remeasurementAccepted",
      label: "Remeasurement accepted",
      oldValue: `${"x".repeat(HISTORY_VALUE_MAX)}…`,
      newValue: null,
      cut: true,
      changedAt: "2026-11-18T10:00:00.000Z",
      userId: "u1",
      userName: "Eva",
      userEmail: "eva@firma.cz",
    });
    // Not found by the look-up that answered: a user since removed.
    expect(historyEntry({ ...row, oldValue: "a" }, new Map())).toMatchObject({ cut: false, userName: "former user", userEmail: "" });
    // The look-up failed: nobody is named.
    expect(historyEntry(row, null)).toMatchObject({ userName: "", userEmail: "" });
    // The Trucking exception's id, kept so that it is added to the claim once, is nothing to read.
    expect(historyEntry({ ...row, field: "claimFromTrucking", oldValue: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0a", newValue: "Cargo claim: Damage" }, null)).toMatchObject({ label: "Added to the claim from Trucking", oldValue: null, newValue: "Cargo claim: Damage" });
    expect(historyEntry({ ...row, field: "claimChanged" }, null).label).toBe("Claim changed");
  });

  it("names the Holiday Cover's job for its own saves, not the service identity it writes as - Trucking's saves stay its own (m26)", () => {
    const system = new Map([["svc", { name: "Trucking (system)", email: "trucking-system+c1@system.invalid" }]]);
    const set = new Date("2026-11-16T06:00:00Z");
    const rows = [
      { id: "a1", userId: "svc", field: "holidayCover", oldValue: "", newValue: "eva@firma.cz", changedAt: set },
      { id: "a2", userId: "svc", field: "absenceCover", oldValue: null, newValue: "Holiday Cover eva@firma.cz while Jan Novák is away 16.11.–20.11.", changedAt: set },
      // Trucking's write as the same identity, at another moment.
      { id: "a3", userId: "svc", field: "deliveryDate", oldValue: null, newValue: "2026-11-20", changedAt: new Date("2026-11-16T06:00:01Z") },
    ];
    const saves = absenceCoverSaves(rows);
    expect(rows.map((r) => historyEntry(r, system, saves)).map((e) => [e.id, e.userName, e.userEmail])).toEqual([
      ["a1", "Holiday Cover (automatic)", ""],
      ["a2", "Holiday Cover (automatic)", ""],
      ["a3", "Trucking (system)", "trucking-system+c1@system.invalid"],
    ]);
    // Named so even when the people could not be looked up.
    expect(historyEntry(rows[0]!, null, saves).userName).toBe("Holiday Cover (automatic)");
  });

  it("keeps a value up to the limit whole", () => {
    expect(historyValue("y".repeat(HISTORY_VALUE_MAX))).toEqual({ value: "y".repeat(HISTORY_VALUE_MAX), cut: false });
  });

  // SH31-1375: 12 cargo lines or 13 containers came as JSON cut in the middle, "Was" and "Became" alike.
  it("sends a list of cargo lines or containers whole, so a change in its last line shows", () => {
    const lines = (last: string) =>
      JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ containerId: null, pieces: "10", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: i === 39 ? last : "50", packageType: "Pallet(s)" })));
    expect(lines("50").length).toBeGreaterThan(HISTORY_VALUE_MAX);
    const row = { id: "a1", userId: "u1", field: "cargoDimensions", oldValue: lines("50"), newValue: lines("77"), changedAt: new Date("2026-12-28T10:00:00Z") };
    expect(historyEntry(row, null)).toMatchObject({ oldValue: lines("50"), newValue: lines("77"), cut: false });
    expect(historyValue(`[${"1".repeat(HISTORY_RECORD_MAX)}`).cut).toBe(true);
  });
});

describe("a page's size", () => {
  it("is 50 unless asked, 1 to 100", () => {
    expect(historyLimit(undefined)).toBe(50);
    expect(historyLimit(0)).toBe(1);
    expect(historyLimit(500)).toBe(100);
    expect(historyLimit(20.7)).toBe(20);
    expect(historyLimit(Number.NaN)).toBe(50);
  });
});

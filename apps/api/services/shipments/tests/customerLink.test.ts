import { describe, expect, it } from "vitest";
import { LINK_ASKS_PER_MINUTE, customerLinkUrl, hashLinkToken, linkAskAllowed, linkMayOpen, linkOpenUntil, looksLikeLinkToken, newLinkToken, publicStatusOf, publicWeightKg } from "../lib/customerLink";
import type { TrackingMilestone } from "../interfaces/interfaces";

const job = { status: "Arrived [IMP]", actualDeliveryDate: null as string | null };
const milestone = (over: Partial<TrackingMilestone> = {}) =>
  ({
    key: "arrived",
    label: "Arrived",
    basis: "ETA / ATA",
    leg: "main",
    place: "Hamburg",
    planned: "2026-11-10",
    plannedTime: "",
    actual: null,
    actualTime: "",
    wasPlanned: "2026-11-01",
    movedDays: 9,
    lateDays: 3,
    detail: "",
    containerNumber: "",
    state: "open",
    taxDate: true,
    recorded: { by: "jana@firma.cz", source: "Person", at: "2026-11-01T10:00:00Z" },
    proposed: { day: "2026-11-09", source: "Document read" },
    ...over,
  }) as unknown as TrackingMilestone;
const shipment = {
  jobNumber: "CZFCL1",
  customerReference: "PO-7",
  tradeDirection: "Import",
  freightMode: "Sea Freight",
  pol: "Shanghai",
  pod: "Hamburg",
  vessel: "EVER TEST",
  voyage: "123E",
  origin: "",
  destination: " Praha ",
  pcs: "3",
  typeOfPackages: "Pallets",
  totalGrossWeightKg: "1,200",
  totalWeightTons: null as string | null,
};
const NOBODY = { name: "", phone: "", email: "" };
const OUR = { name: "Our Firm s.r.o.", phone: " +420 222 333 444 ", email: "ops@firma.test" };

describe("the token", () => {
  it("is long, random, and only its hash is kept", () => {
    const a = newLinkToken();
    expect(looksLikeLinkToken(a.token)).toBe(true);
    expect(a.hash).toBe(hashLinkToken(a.token));
    expect(a.hash).not.toContain(a.token);
    expect(newLinkToken().token).not.toBe(a.token);
  });
  it("turns away anything of another shape", () => {
    expect(looksLikeLinkToken("short")).toBe(false);
    expect(looksLikeLinkToken(`${"a".repeat(42)}/`)).toBe(false);
    expect(looksLikeLinkToken(undefined)).toBe(false);
  });
  it("makes a page address", () => {
    expect(customerLinkUrl("https://app.test/", "abc")).toBe("https://app.test/track/abc");
  });
});

describe("how long a link opens", () => {
  it("stays open until 30 days after the delivery", () => {
    expect(linkOpenUntil(null)).toBeNull();
    expect(linkOpenUntil("2026-11-01")).toBe("2026-12-01");
    expect(linkMayOpen(job, "2030-01-01")).toBe(true);
    expect(linkMayOpen({ ...job, actualDeliveryDate: "2026-11-01" }, "2026-12-01")).toBe(true);
    expect(linkMayOpen({ ...job, actualDeliveryDate: "2026-11-01" }, "2026-12-02")).toBe(false);
  });
  it("closes on a cancelled job", () => {
    expect(linkMayOpen({ ...job, status: "Cancelled Shipment" }, "2026-11-01")).toBe(false);
  });
});

describe("what a customer sees", () => {
  const status = publicStatusOf({ ...shipment, internalNote: "margin 40%" } as typeof shipment, [milestone()], ["CSQU3054383"], OUR, new Date("2026-11-06T12:00:00Z"));

  it("shows the job's route and dates", () => {
    expect(status).toMatchObject({ ourCompany: "Our Firm s.r.o.", reference: "CZFCL1", customerReference: "PO-7", pol: "Shanghai", pod: "Hamburg", vessel: "EVER TEST 123E", containers: ["CSQU3054383"] });
    expect(status.milestones[0]).toEqual({ key: "arrived", label: "Arrived", leg: "main", place: "Hamburg", planned: "2026-11-10", actual: null, detail: "", state: "open" });
  });

  it("names the final destination, what travels and how to reach us (user council E10)", () => {
    expect(status).toMatchObject({ origin: "", destination: "Praha", pieces: "3", packageType: "Pallets", weightKg: "1,200", ourPhone: "+420 222 333 444", ourEmail: "ops@firma.test" });
  });

  it("gives the typed tons in kg when the cargo lines give no weight", () => {
    expect(publicWeightKg({ totalGrossWeightKg: "", totalWeightTons: "1.2" })).toBe("1,200");
    expect(publicWeightKg({ totalGrossWeightKg: "", totalWeightTons: "0.4555" })).toBe("455.5");
    expect(publicWeightKg({ totalGrossWeightKg: "", totalWeightTons: null })).toBe("");
    expect(publicWeightKg({ totalGrossWeightKg: "", totalWeightTons: "0" })).toBe("");
    expect(publicWeightKg({ totalGrossWeightKg: "800", totalWeightTons: "1.2" })).toBe("800");
  });

  it("lets out no name, mark, proposal or unnamed field", () => {
    const text = JSON.stringify(status);
    for (const inner of ["jana@firma.cz", "Document read", "2026-11-09", "2026-11-01", "margin", "taxDate", "lateDays", "recorded", "proposed"]) expect(text).not.toContain(inner);
  });

  const statesOf = (states: TrackingMilestone["state"][]) =>
    publicStatusOf(shipment, states.map((state, i) => milestone({ key: `k${i}`, state })), [], NOBODY, new Date()).milestones.map((m) => m.state);

  it("shows a step whose planned day passed with no actual as not yet confirmed, never late", () => {
    const row = publicStatusOf(shipment, [milestone({ state: "late", lateDays: 18 })], [], NOBODY, new Date()).milestones[0]!;
    expect(row.state).toBe("unconfirmed");
    expect(JSON.stringify(row)).not.toMatch(/late|18/i);
  });

  it("keeps only the first open step as the next one", () => {
    // The council's link: "Departed" planned 18 days ago with no actual, "Arrived" still ahead.
    expect(statesOf(["done", "late", "next", "open"])).toEqual(["done", "unconfirmed", "open", "open"]);
    expect(statesOf(["done", "next", "open"])).toEqual(["done", "next", "open"]);
    expect(statesOf(["done", "next", "late"])).toEqual(["done", "next", "unconfirmed"]);
    expect(statesOf(["late", "late", "next"])).toEqual(["unconfirmed", "unconfirmed", "open"]);
    // A step the Tracking tab won't count for the next one (a planned-only row) stays planned.
    expect(statesOf(["done", "planned", "next"])).toEqual(["done", "open", "next"]);
  });

  it("leaves an earlier step nobody noted, while a later one happened, as planned", () => {
    // The Tracking tab marks it late only when the invoice hangs on it: that is ours, not the customer's.
    expect(statesOf(["late", "done", "next"])).toEqual(["open", "done", "next"]);
  });

  it("keeps a detail only on the customs row: others can hold a person's note", () => {
    const rows = publicStatusOf(shipment, [milestone({ key: "pod", detail: "Left with the guard, ring Jana" }), milestone({ key: "customs", detail: "Under Customs Clearance" })], [], NOBODY, new Date()).milestones;
    expect(rows.map((r) => r.detail)).toEqual(["", "Under Customs Clearance"]);
  });
});

// SH31-3375: a flood of one link is stopped, a customer reloading the page is not.
describe("how often a link may be asked", () => {
  it("lets one link through a set number of times in a rolling minute, each link on its own", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < LINK_ASKS_PER_MINUTE; i++) expect(linkAskAllowed("busy", t0 + i)).toBe(true);
    expect(linkAskAllowed("busy", t0 + 100)).toBe(false);
    expect(linkAskAllowed("other", t0 + 100)).toBe(true);
    // A refused ask is not counted: the minute ends however often the page is reloaded meanwhile.
    expect(linkAskAllowed("busy", t0 + 60_000)).toBe(true);
  });

  it("forgets the link asked longest ago when too many are counted", () => {
    const t0 = 9_000_000;
    for (let i = 0; i < LINK_ASKS_PER_MINUTE; i++) linkAskAllowed("first", t0);
    expect(linkAskAllowed("first", t0)).toBe(false);
    for (let i = 0; i < 10_000; i++) linkAskAllowed(`link-${i}`, t0);
    expect(linkAskAllowed("first", t0)).toBe(true);
  });
});

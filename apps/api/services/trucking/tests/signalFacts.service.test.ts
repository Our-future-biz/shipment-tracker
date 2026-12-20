import { beforeEach, describe, expect, it, vi } from "vitest";

// What is read for the signals of Council Outlay 16, step 3: only what can concern a consignment, and the cargo
// claims of the jobs on the consignment they are about.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ shipments: { _internalTruckingCargoClaims: vi.fn() } }));
vi.mock("../repositories/exception.repository", () => ({ exceptionRepository: { waitingCounts: vi.fn(), redeliveredAt: vi.fn(async () => new Map()), consignmentsOfClaims: vi.fn() } }));
vi.mock("../repositories/event.repository", () => ({ priceEvents: vi.fn(async () => []) }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: { findMany: vi.fn() } }));
vi.mock("../repositories/truckingDocument.repository", () => ({ truckingDocumentRepository: { withAdrDocument: vi.fn() } }));
vi.mock("../services/haulier.service", () => ({ toProfile: (p: unknown) => p }));
vi.mock("../lib/haulierRules", () => ({ vettedProfile: (p: { adrCapable: boolean }) => p }));
vi.mock("../lib/stopHolidays", () => ({ countryHolidays: vi.fn(async () => []) }));

import { shipments } from "~encore/clients";
import { countryHolidays } from "../lib/stopHolidays";
import { exceptionRepository } from "../repositories/exception.repository";
import { haulierRepository } from "../repositories/haulier.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import type { TruckingSettings } from "../interfaces/interfaces";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import { signalFactsOf } from "../services/signalFacts.service";

const settings = { adrSafetyAdviser: { name: "Eva", phone: "1", email: "" }, waitingFreeTime: { ftlMinutes: 120, ltlMinutes: 30 } } as TruckingSettings;
const row = (id: string, over: object = {}) =>
  ({ id, shipmentId: "s1", scope: "FTL", status: "PICKED_UP", load: { adr: false }, pickup: {}, delivery: {}, pickedUpAt: new Date(), gateInAt: null, deliveredAt: null, readyToBillAt: null, cancelledAt: null, ...over }) as unknown as TruckingConsignmentRecord;
const read = (rows: TruckingConsignmentRecord[], trip: Partial<TruckingTripRecord> | null = null) => signalFactsOf("c1", rows, () => trip as TruckingTripRecord | null, { legs: [], tripOf: new Map() }, settings, ["2026-12-28"], () => false);
const claimsAre = (...claims: [consignmentId: string, claimId: string, text: string][]) =>
  vi.mocked(shipments._internalTruckingCargoClaims).mockResolvedValue({ claims: claims.map(([consignmentId, claimId, text]) => ({ consignmentId, claimId, text, urgent: false })) });

beforeEach(() => {
  vi.clearAllMocks();
  claimsAre();
  vi.mocked(exceptionRepository.waitingCounts).mockResolvedValue(new Map());
  vi.mocked(exceptionRepository.consignmentsOfClaims).mockResolvedValue(new Map());
  vi.mocked(haulierRepository.findMany).mockResolvedValue([{ profile: { customerId: "h1" }, adrCapable: true }] as never);
  vi.mocked(truckingDocumentRepository.withAdrDocument).mockResolvedValue(new Set(["A"]));
});

it("reads nothing for consignments none of it can concern", async () => {
  const { of, claimsKnown } = await read([row("A", { status: "BOOKED", pickedUpAt: null })]);
  expect([of("A"), claimsKnown]).toEqual([{ runs: [], freeMinutes: 120 }, true]);
  for (const read of [shipments._internalTruckingCargoClaims, exceptionRepository.waitingCounts, haulierRepository.findMany, truckingDocumentRepository.withAdrDocument]) expect(read).not.toHaveBeenCalled();
});

it("says what stops dangerous goods by the haulier's approval and the document; a cancelled trip is none", async () => {
  const adr = (id: string) => row(id, { status: "PLANNED", pickedUpAt: null, load: { adr: true } });
  const trip = { haulierCustomerId: "h1", haulierName: "Bravo", orderSentAt: null, orderChangedAt: null, cancelledAt: null };
  const { of } = await read([adr("A"), adr("B")], trip);
  expect(of("A").adrStops).toEqual([]);
  expect(of("B").adrStops).toEqual(["the ADR transport document is not uploaded"]);
  expect((await read([adr("A")], { ...trip, haulierCustomerId: "h2" })).of("A").adrStops).toEqual(["Bravo is not approved as ADR-capable"]);
  expect((await read([adr("A")], { ...trip, haulierCustomerId: "h2", cancelledAt: new Date() })).of("A").adrStops).toEqual([]);
});

it("counts the waiting times recorded only where a truck waited too long", async () => {
  const pickup = { actualArrival: "2026-12-14T08:00:00Z", actualDeparture: "2026-12-14T11:00:00Z" };
  vi.mocked(exceptionRepository.waitingCounts).mockResolvedValue(new Map([["A", 1]]));
  const { of } = await read([row("A", { pickup }), row("B")]);
  expect(exceptionRepository.waitingCounts).toHaveBeenCalledWith("c1", ["A"]);
  expect(of("A").waiting).toEqual({ stops: [{ place: "pick-up", minutes: 180, over: 60 }], recorded: 1 });
  expect(of("B").waiting).toBeUndefined();
});

describe("the cargo claims of the jobs", () => {
  it("are on the consignment whose damage they are for; one written by hand is on each, said once", async () => {
    claimsAre(["A", "ours", "ours"], ["B", "ours", "ours"], ["A", "hand", "by hand"], ["B", "hand", "by hand"], ["B", "hand2", "by hand"]);
    vi.mocked(exceptionRepository.consignmentsOfClaims).mockResolvedValue(new Map([["ours", new Set(["A"])]]));
    const { of } = await read([row("A", { deliveredAt: new Date("2026-12-14T10:00:00Z") }), row("B")]);
    expect(of("A").jobClaims?.map((c) => c.text)).toEqual(["ours", "by hand"]);
    expect(of("B").jobClaims?.map((c) => c.text)).toEqual(["by hand"]);
    expect(shipments._internalTruckingCargoClaims).toHaveBeenCalledWith({
      consignments: [{ id: "A", shipmentId: "s1", deliveredAt: "2026-12-14T10:00:00.000Z" }, { id: "B", shipmentId: "s1", deliveredAt: null }],
      holidays: ["2026-12-28"],
    });
  });
  it("are asked 500 at a time, and are not known when Shipments does not answer", async () => {
    await read(Array.from({ length: 501 }, (_, i) => row(`c${i}`)));
    expect(vi.mocked(shipments._internalTruckingCargoClaims).mock.calls.map(([q]) => q.consignments.length)).toEqual([500, 1]);
    vi.mocked(shipments._internalTruckingCargoClaims).mockRejectedValue(new Error("down"));
    const { of, claimsKnown } = await read([row("A")]);
    expect([of("A").jobClaims, claimsKnown]).toEqual([undefined, false]);
  });
});

describe("a stop abroad on a day off of its country", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T10:00:00Z"));
    return () => vi.useRealTimers();
  });
  const toGermany = () => row("A", { promisedDate: "2026-12-25", delivery: { country: "DE" } });

  it("is said from the days off uploaded for the country", async () => {
    vi.mocked(countryHolidays).mockResolvedValue(["2026-12-25"]);
    const { of, stopDaysKnown } = await read([toGermany()]);
    expect([of("A").closedStops, stopDaysKnown]).toEqual([["Delivery on Fri 25.12. is a public holiday in Germany: check that somebody is there"], true]);
  });

  it("is not known when the country's days off cannot be read: named, never taken as no day off", async () => {
    vi.mocked(countryHolidays).mockRejectedValue(new Error("holidays down"));
    const { of, stopDaysKnown } = await read([toGermany()]);
    expect([of("A").closedStops, stopDaysKnown]).toEqual([undefined, false]);
  });
});

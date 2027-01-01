import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ partiesOfShipments: vi.fn(), recordTyped: vi.fn() }));
const customers = vi.hoisted(() => ({ _internalScreeningOf: vi.fn() }));
const emails = vi.hoisted(() => ({ userEmailOf: vi.fn(async () => "petra@ourfuture.biz") }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
// How long a clear screening counts, the files on a shipment, and the telling of a match (Council Outlay 19, C4-C8): stand-ins.
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: { get: vi.fn(async () => null) } }));
vi.mock("../../repositories/shipmentAttachment.repository", () => ({ shipmentAttachmentRepository: { documentTypesByShipmentIds: vi.fn(async () => []) } }));
vi.mock("../../services/coLoadingMatchNotice.service", () => ({ coLoadingMatchNoticeService: { nameScreened: vi.fn(async () => undefined), companyScreened: vi.fn(async () => 0) } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({ customers }));
vi.mock("../../../../lib/companyUsers", () => emails);
vi.mock("../../repositories/coLoadingPartyScreening.repository", () => ({ coLoadingPartyScreeningRepository: repo }));

import type { TypedScreening } from "../../lib/coLoadingScreening";
import { CLEAR_NOT_JUDGED, coLoadingPartyScreeningService as service } from "../../services/coLoadingPartyScreening.service";

// Test Council fix step 1, part 3: the screening of a shipment's parties where people decide (S2-Q2),
// and the screening the desk records for a party typed by hand on the sailing's card (S2-Q3), against
// stand-ins for the database, the Customer Database and the login. The rules are lib/screening's.
// Review money M2: the screening of a typed name follows the name, from any of the company's shipments,
// and a Customer Database company of the same name that matched is a match of the name.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SAILING = "22222222-2222-4222-8222-222222222222";
const SHIP = "00000000-0000-4000-8000-000000000001";
const ACME = "a0000000-0000-4000-8000-000000000001";
const NINGBO = "b0000000-0000-4000-8000-000000000002";
const USER = { userID: "u-user", role: "user" };
const MANAGER = { userID: "u-manager", role: "manager" };
const party = (more = {}) => ({ shipmentId: SHIP, jobNumber: "CZLCL1", status: "Booked [IMP]", customerId: ACME, customer: "Acme", shipperId: null, shipper: "Ningbo Tools", consigneeId: null, consignee: "", ...more });
const input = (more = {}) => ({ name: " Ningbo Tools ", result: "clear", lists: " EU, UN, OFAC ", note: " Checked on the EU map ", ...more });
const recorded = (result: string, at: string, more: Partial<TypedScreening> = {}): TypedScreening => ({ nameKey: "ningbo tools", result, lists: "OFAC", note: "SDN entry", by: "eva@ourfuture.biz", at, ...more });
const ningboCompany = (result = "match", screenedAt = "2026-11-02T08:00:00.000Z") => ({ id: NINGBO, companyName: "Ningbo  Tools", result, screenedAt });

// What each of the sailing's shipments that carry the name reads of it, as the repository hands it to the judge under the
// lock (Review 2, R2-M1): the name's newest of each result on any of the company's shipments, and the shipment's own (`own`).
let onShipments: TypedScreening[][] = [[]];
const own = (t: TypedScreening): TypedScreening => ({ ...t, own: true });
beforeEach(() => {
  vi.clearAllMocks();
  onShipments = [[]];
  repo.recordTyped.mockImplementation(async (_s: string, _c: string, _w: unknown, _cancelled: string, judge: (onShipments: readonly (readonly TypedScreening[])[]) => void) => {
    judge(onShipments);
    return { recorded: 2 };
  });
  customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme s.r.o.", result: "match", screenedAt: "2026-11-01T08:00:00Z" }] });
});

describe("the screening of shipments, beside Link shipments and on a shipment's page (S2-Q2)", () => {
  it("reads the company's own shipments once, and the Customer Database once - with the names typed by hand - for every shipment asked", async () => {
    repo.partiesOfShipments.mockResolvedValue([party()]);
    const answer = await service.ofShipments([SHIP, SHIP.toUpperCase(), "not-an-id"], COMPANY);
    expect(repo.partiesOfShipments).toHaveBeenCalledWith([SHIP], COMPANY);
    expect(customers._internalScreeningOf).toHaveBeenCalledTimes(1);
    expect(customers._internalScreeningOf).toHaveBeenCalledWith({ customerIds: [ACME], nameKeys: ["ningbo tools"], withDeleted: true });
    expect(answer.read).toBe(true);
    expect(answer.shipments).toMatchObject([{ shipmentId: SHIP, hits: 1, unscreened: 1 }]);
  });

  it("shows a match recorded for the typed name on another shipment, and a Customer Database company of the same name that matched (Review money M2)", async () => {
    // WEEK 48's match of the name, on another shipment: the repository reads it by the name.
    repo.partiesOfShipments.mockResolvedValue([party({ typed: [recorded("match", "2026-11-20T09:00:00.000Z", { recordedOn: "CZLCL00000301" })] })]);
    const fromAnother = await service.ofShipments([SHIP], COMPANY);
    expect(fromAnother.shipments[0]!.parties.find((p) => p.customerId === null)).toMatchObject({ name: "Ningbo Tools", state: "match", recorded: { recordedOn: "CZLCL00000301" } });
    expect(fromAnother.shipments[0]!.hits).toBe(2);
    // Never screened as a typed name, but a company of that name matched in the Customer Database.
    repo.partiesOfShipments.mockResolvedValue([party()]);
    customers._internalScreeningOf.mockResolvedValue({ parties: [{ id: ACME, companyName: "Acme s.r.o.", result: "clear", screenedAt: "2026-11-01T08:00:00Z" }], named: [ningboCompany()] });
    const asCompany = await service.ofShipments([SHIP], COMPANY);
    expect(asCompany.shipments[0]!.parties.find((p) => p.customerId === null)).toMatchObject({ state: "match", recorded: { company: { id: NINGBO, name: "Ningbo  Tools" } } });
    expect(asCompany.shipments[0]).toMatchObject({ hits: 1, unscreened: 0 });
  });

  it("keeps a match on every shipment of the name but the ones a manager cleared after it, in Link shipments and on each shipment's page (Review 2, R2-M1)", async () => {
    const match20 = recorded("match", "2026-11-20T09:00:00.000Z", { recordedOn: "CZLCL00000301" });
    const clear22 = recorded("clear", "2026-11-22T09:00:00.000Z", { note: "Another company of the same name", recordedOn: "CZLCL00000315" });
    const OTHER = "00000000-0000-4000-8000-000000000002";
    repo.partiesOfShipments.mockResolvedValue([
      // WEEK 49's house, cleared by the manager: clear.
      party({ jobNumber: "CZLCL00000315", customerId: null, customer: "", typed: [clear22, match20, own(clear22)] }),
      // A new house of the name, on no sailing yet: the match.
      party({ shipmentId: OTHER, jobNumber: "CZLCL00000340", customerId: null, customer: "", typed: [clear22, match20] }),
    ]);
    const answer = await service.ofShipments([SHIP, OTHER], COMPANY);
    expect(answer.shipments.map((s) => [s.shipmentId, s.hits, s.parties.map((p) => p.state)])).toEqual([
      [SHIP, 0, ["clear"]],
      [OTHER, 1, ["match"]],
    ]);
  });

  it("says when the Customer Database did not answer, never 'all clear'", async () => {
    repo.partiesOfShipments.mockResolvedValue([party()]);
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    expect(await service.ofShipments([SHIP], COMPANY)).toEqual({ read: false, shipments: [{ shipmentId: SHIP, parties: [], unscreened: 0, hits: 0 }] });
  });

  it("asks nothing for no shipment, and refuses more than a page of them", async () => {
    expect(await service.ofShipments([], COMPANY)).toEqual({ read: true, shipments: [] });
    expect(repo.partiesOfShipments).not.toHaveBeenCalled();
    const many = Array.from({ length: 201 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    await expect(service.ofShipments(many, COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("a screening recorded for a party typed by hand (S2-Q3)", () => {
  it("is recorded by anyone, stamped with their e-mail, on the sailing's shipments that carry the name", async () => {
    await service.recordTyped(SAILING, COMPANY, USER, input());
    expect(repo.recordTyped).toHaveBeenCalledWith(
      SAILING,
      COMPANY,
      { partyName: "Ningbo Tools", result: "clear", lists: "EU, UN, OFAC", note: "Checked on the EU map", screenedBy: "petra@ourfuture.biz", screenedByUserId: "u-user" },
      "Cancelled Shipment",
      expect.any(Function),
    );
    // A clear is judged on the Customer Database's companies of the name too: asked for by the name alone.
    expect(customers._internalScreeningOf).toHaveBeenCalledWith({ customerIds: [], nameKeys: ["ningbo tools"], withDeleted: true });
  });

  it("refuses what says too little before anything is read", async () => {
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ name: "  " }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ lists: "" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ result: "match", note: "" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ result: "fine" }))).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.recordTyped).not.toHaveBeenCalled();
  });

  it("says a malformed sailing id is no sailing, before anything else is read (Review money minor 13)", async () => {
    await expect(service.recordTyped("not-a-sailing", COMPANY, USER, input())).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    await expect(service.recordTyped("1; drop table", COMPANY, USER, input({ name: "" }))).rejects.toMatchObject({ code: "not_found" });
    expect(customers._internalScreeningOf).not.toHaveBeenCalled();
    expect(repo.recordTyped).not.toHaveBeenCalled();
  });

  it("sets a name that matched back to clear by a manager only, with the reason - judged on what the sailing's shipments show, as the Customer Database does (and S2-16)", async () => {
    onShipments = [[recorded("match", "2026-11-20T09:00:00.000Z")]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied" });
    onShipments = [[recorded("possible_match", "2026-11-20T09:00:00.000Z")]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.recordTyped(SAILING, COMPANY, MANAGER, input({ note: "" }))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.recordTyped(SAILING, COMPANY, MANAGER, input({ note: "Another company of the same name, other city" }))).resolves.toBeUndefined();
    // A match recorded again is anyone's, and needs no Customer Database.
    customers._internalScreeningOf.mockClear();
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ result: "match", note: "Still on the OFAC list" }))).resolves.toBeUndefined();
    expect(customers._internalScreeningOf).not.toHaveBeenCalled();
  });

  it("refuses a plain user's clear over a match recorded for the name on last week's sailing - the scenario of Review money M2", async () => {
    // WEEK 48's card recorded the Match on CZLCL…301; the plain user clears it on WEEK 49's card.
    onShipments = [[recorded("match", "2026-11-20T09:00:00.000Z", { recordedOn: "CZLCL00000301" })]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("only a manager") });
  });

  // Review 2, R2-M1: this test used to let a plain user clear wherever the name's newest screening was a manager's clear. A
  // manager's clear after a match is now the cleared shipments' own: elsewhere the match still holds, and so does the refusal.
  it("lets a plain user screen clear again only where a manager cleared the shipments' party after the match - not on another sailing of the name", async () => {
    const match20 = recorded("match", "2026-11-20T09:00:00.000Z", { recordedOn: "CZLCL00000301" });
    const clear22 = recorded("clear", "2026-11-22T09:00:00.000Z", { note: "Another company of the same name", recordedOn: "CZLCL00000315" });
    // WEEK 49's own shipment, cleared by the manager: a plain user may screen it clear again.
    onShipments = [[clear22, match20, own(clear22)]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).resolves.toBeUndefined();
    // WEEK 49 with a shipment linked since that the manager did not clear: refused while it shows the match.
    onShipments = [[clear22, match20, own(clear22)], [clear22, match20]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied" });
    // WEEK 48, which carries the listed company: its own newest is the match, so the manager's clear on WEEK 49 does not reach it.
    onShipments = [[clear22, match20, own(match20)]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied" });
    // A newer hit beats the manager's older clear.
    onShipments = [[clear22, match20, own(clear22), recorded("possible_match", "2026-11-25T09:00:00.000Z", { recordedOn: "CZLCL00000360" })]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("refuses a plain user's clear of a name that reads as a Customer Database company that matched, naming the company", async () => {
    customers._internalScreeningOf.mockResolvedValue({ parties: [], named: [ningboCompany()] });
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({
      code: "permission_denied",
      message: "Ningbo  Tools in the Customer Database reads as this name and its screening found a match: only a manager records this party as clear.",
    });
    // Renamed since: the name typed is one it had before.
    customers._internalScreeningOf.mockResolvedValue({ parties: [], named: [{ ...ningboCompany(), companyName: "Blue Harbour Ltd", nameKeys: [input().name.trim().replace(/\s+/g, " ").toLowerCase()] }] });
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({
      message: "Blue Harbour Ltd in the Customer Database had this name before and its screening found a match: only a manager records this party as clear.",
    });
    await expect(service.recordTyped(SAILING, COMPANY, MANAGER, input({ note: "Another company: Yiwu, other registration" }))).resolves.toBeUndefined();
    // The manager's clear after the company's match stands on the shipments it was recorded with: there a plain user may screen again.
    onShipments = [[own(recorded("clear", "2026-11-10T09:00:00.000Z", { note: "Another company: Yiwu" }))]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).resolves.toBeUndefined();
  });

  it("refuses a plain user's clear on WEEK 52's new house of the listed company after a manager cleared WEEK 49's party - the review's second scenario (Review 2, R2-M1)", async () => {
    // 2 Nov the company matched in the Customer Database; 10 Nov a manager cleared the typed name on WEEK 49 for another company.
    customers._internalScreeningOf.mockResolvedValue({ parties: [], named: [ningboCompany()] });
    onShipments = [[recorded("clear", "2026-11-10T09:00:00.000Z", { note: "Another company: Yiwu", recordedOn: "CZLCL00000315" })]];
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "permission_denied", message: expect.stringContaining("Ningbo  Tools in the Customer Database") });
    // A manager may, with the reason: for WEEK 52's shipments only.
    await expect(service.recordTyped(SAILING, COMPANY, MANAGER, input({ note: "The same company? No: Hangzhou, other registration" }))).resolves.toBeUndefined();
  });

  it("records no clear while the Customer Database cannot say whether a company of the name matched", async () => {
    customers._internalScreeningOf.mockRejectedValue(new Error("customers down"));
    await expect(service.recordTyped(SAILING, COMPANY, MANAGER, input())).rejects.toMatchObject({ code: "unavailable", message: CLEAR_NOT_JUDGED });
    expect(repo.recordTyped).not.toHaveBeenCalled();
    // A match is recorded all the same.
    await expect(service.recordTyped(SAILING, COMPANY, USER, input({ result: "match", note: "OFAC SDN" }))).resolves.toBeUndefined();
  });

  it("says when the sailing is gone, or no shipment on it carries the name typed by hand any more", async () => {
    repo.recordTyped.mockResolvedValueOnce("gone");
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "not_found" });
    repo.recordTyped.mockResolvedValueOnce("none");
    await expect(service.recordTyped(SAILING, COMPANY, USER, input())).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Ningbo Tools") });
  });
});

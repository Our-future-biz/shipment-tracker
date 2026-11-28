import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { sailingScreening, typedNameScreening, type TypedScreening } from "../../lib/coLoadingScreening";
import { coLoadingPartyScreeningRepository as repo, type TypedScreeningWrite } from "../../repositories/coLoadingPartyScreening.repository";
import { coLoadingSailingRepository as sailingRepo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingPartyScreeningTable as screenings } from "../../schemas/coLoadingPartyScreening.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// The SQL behind a screening recorded for a party typed by hand (Test Council S2-Q3, migration 0117),
// against the shipments database: written on every live shipment of the sailing that types the name,
// judged under the sailing's lock on what each of those shipments reads of the name, and read back by
// the name - a match recorded on one sailing's shipment counts on every shipment that types the name
// (Review money M2), a clear made after a match only on the shipments it was recorded with (Review 2,
// R2-M1; the rule is lib/coLoadingScreening typedNameScreening). Every row belongs to the test's own
// company. Runs only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const JANA = { id: randomUUID(), name: "Jana Nová" };
const open = () => "";
const write = (more: Partial<TypedScreeningWrite> = {}): TypedScreeningWrite => ({
  partyName: "Ningbo Tools Co., Ltd.",
  result: "clear",
  lists: "EU, UN, OFAC",
  note: "",
  screenedBy: "jana@ourfuture.biz",
  screenedByUserId: JANA.id,
  ...more,
});

const newSailing = async (companyId: string, vessel = "WEEK 51") => {
  const [row] = await db
    .insert(sailings)
    .values({ companyId, serviceId: randomUUID(), vessel, voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" })
    .returning();
  return row!;
};
const newShipment = async (companyId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) => {
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZLCL${randomUUID().slice(0, 8)}`, tradeDirection: "Import", ...more }).returning();
  return row!;
};
// A shipment's parties as the screening reads them.
const names = (s: typeof shipmentTable.$inferSelect) => ({ shipmentId: s.id, customerId: s.customerId, customer: s.customer, shipperId: s.shipperId, shipper: s.shipper, consigneeId: s.consigneeId, consignee: s.consignee });
const recorded = (companyId: string) => db.select().from(screenings).where(eq(screenings.companyId, companyId)).orderBy(asc(screenings.createdAt), asc(screenings.shipmentId));
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
// What counts on a shipment for the name "Ningbo Tools", from what the repository hands it.
const counts = (entries: readonly TypedScreening[]) => typedNameScreening("ningbo tools", entries, []);
// The day a clear screening's year is judged against: the rows are written now.
const TODAY = new Date().toISOString().slice(0, 10);

describe("a screening recorded for a party typed by hand (S2-Q3)", () => {
  it("is written on each live shipment of the sailing that types the name, whatever its spaces and capitals - not on a cancelled one, one that picked the company, or another sailing's", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId)];
    const a = await newShipment(companyId, { shipper: "Ningbo Tools Co., Ltd." });
    const b = await newShipment(companyId, { consignee: "  NINGBO tools co.,  ltd. " });
    const cancelled = await newShipment(companyId, { shipper: "Ningbo Tools Co., Ltd.", status: CANCELLED_STATUS });
    const picked = await newShipment(companyId, { shipperId: randomUUID(), shipper: "Ningbo Tools Co., Ltd." });
    const elsewhere = await newShipment(companyId, { shipper: "Ningbo Tools Co., Ltd." });
    await sailingRepo.link(x.id, [a.id, b.id, cancelled.id, picked.id], companyId, JANA, open);
    await sailingRepo.link(y.id, [elsewhere.id], companyId, JANA, open);
    expect(await repo.recordTyped(x.id, companyId, write(), CANCELLED_STATUS, () => undefined)).toEqual({ recorded: 2 });
    const rows = await recorded(companyId);
    expect(rows.map((r) => r.shipmentId).sort()).toEqual([a.id, b.id].sort());
    expect(rows[0]).toMatchObject({ sailingId: x.id, partyName: "Ningbo Tools Co., Ltd.", nameKey: "ningbo tools co., ltd.", result: "clear", lists: "EU, UN, OFAC", screenedBy: "jana@ourfuture.biz", screenedByUserId: JANA.id });
  });

  it("hands the judge what each shipment of the sailing that carries the name reads of it - last week's sailing's match too - and writes nothing when refused (Review money M2, Review 2 R2-M1)", async () => {
    const companyId = randomUUID();
    const [week48, week49] = [await newSailing(companyId, "WEEK 48"), await newSailing(companyId, "WEEK 49")];
    const a = await newShipment(companyId, { jobNumber: "CZLCL00000301", shipper: "Ningbo Tools" });
    const b = await newShipment(companyId, { jobNumber: "CZLCL00000315", shipper: "ningbo  tools" });
    await sailingRepo.link(week48.id, [a.id], companyId, JANA, open);
    await sailingRepo.link(week49.id, [b.id], companyId, JANA, open);
    await repo.recordTyped(week48.id, companyId, write({ partyName: "Ningbo Tools", result: "match", note: "OFAC SDN" }), CANCELLED_STATUS, () => undefined);
    // The plain user's clear on WEEK 49's card sees WEEK 48's match, though it was recorded on another shipment.
    let seen: readonly (readonly TypedScreening[])[] = [];
    const refuse = (onShipments: readonly (readonly TypedScreening[])[]) => {
      seen = onShipments;
      throw new Error("refused");
    };
    await expect(repo.recordTyped(week49.id, companyId, write({ partyName: "Ningbo Tools" }), CANCELLED_STATUS, refuse)).rejects.toThrow("refused");
    expect(seen).toEqual([[expect.objectContaining({ nameKey: "ningbo tools", result: "match", note: "OFAC SDN", recordedOn: "CZLCL00000301" })]]);
    expect(counts(seen[0]!)).toMatchObject({ result: "match" });
    expect(await recorded(companyId)).toHaveLength(1);
    // Another company's screening of the same name is never seen.
    const other = randomUUID();
    const z = await newSailing(other);
    const c = await newShipment(other, { shipper: "Ningbo Tools" });
    await sailingRepo.link(z.id, [c.id], other, JANA, open);
    let otherSeen: readonly (readonly TypedScreening[])[] = [];
    await repo.recordTyped(z.id, other, write({ partyName: "Ningbo Tools" }), CANCELLED_STATUS, (onShipments) => {
      otherSeen = onShipments;
    });
    expect(otherSeen).toEqual([[]]);
  });

  it("says when no shipment of the sailing types the name, and when the sailing is another company's or gone", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const x = await newSailing(companyId);
    const a = await newShipment(companyId, { shipper: "Ningbo Tools" });
    await sailingRepo.link(x.id, [a.id], companyId, JANA, open);
    expect(await repo.recordTyped(x.id, companyId, write({ partyName: "Someone Else" }), CANCELLED_STATUS, () => undefined)).toBe("none");
    expect(await repo.recordTyped(x.id, other, write({ partyName: "Ningbo Tools" }), CANCELLED_STATUS, () => undefined)).toBe("gone");
    expect(await recorded(companyId)).toEqual([]);
  });

  it("is read back by the name: its newest of each result on any of the company's shipments, on every shipment that types it - linked to a sailing or not - with the shipment's own", async () => {
    const companyId = randomUUID();
    const [week48, week49] = [await newSailing(companyId, "WEEK 48"), await newSailing(companyId, "WEEK 49")];
    const a = await newShipment(companyId, { jobNumber: "CZLCLA1", shipper: "Ningbo Tools" });
    const b = await newShipment(companyId, { jobNumber: "CZLCLB2", consignee: "NINGBO TOOLS" });
    // Not linked to any sailing yet: what Link shipments and the shipment's page read.
    const c = await newShipment(companyId, { jobNumber: "CZLCLC3", customer: "ningbo tools" });
    const unscreened = await newShipment(companyId, { jobNumber: "CZLCLD4", shipper: "Somebody Else" });
    await sailingRepo.link(week48.id, [a.id], companyId, JANA, open);
    await sailingRepo.link(week49.id, [b.id], companyId, JANA, open);
    await repo.recordTyped(week48.id, companyId, write({ partyName: "Ningbo Tools", result: "possible_match", note: "Same name as an SDN entry" }), CANCELLED_STATUS, () => undefined);
    await pause();
    await repo.recordTyped(week48.id, companyId, write({ partyName: "Ningbo Tools", result: "match", note: "OFAC SDN" }), CANCELLED_STATUS, () => undefined);
    const typed = await repo.typedOf([names(a), names(b), names(c), names(unscreened)], companyId);
    const match = { nameKey: "ningbo tools", result: "match", lists: "EU, UN, OFAC", note: "OFAC SDN", by: "jana@ourfuture.biz", at: expect.any(String), recordedOn: "CZLCLA1" };
    const possible = expect.objectContaining({ result: "possible_match", note: "Same name as an SDN entry", recordedOn: "CZLCLA1" });
    // The name's newest of each result, a's own newest marked as its own.
    expect(typed.get(a.id)).toEqual([match, possible, { ...match, own: true }]);
    expect(typed.get(b.id)).toEqual([match, possible]);
    expect(typed.get(c.id)).toEqual([match, possible]);
    expect(typed.has(unscreened.id)).toBe(false);
    for (const id of [a.id, b.id, c.id]) expect(counts(typed.get(id)!)).toMatchObject({ result: "match", recordedOn: "CZLCLA1" });
    // WEEK 49 carries the name on another shipment than the one it was screened on: its card reads the match.
    const week49Parties = await sailingRepo.partiesOf([week49.id], companyId);
    expect(week49Parties[0]).toMatchObject({ jobNumber: "CZLCLB2" });
    expect(sailingScreening(week49Parties, new Map(), TODAY, CANCELLED_STATUS)).toMatchObject({ hits: 1 });
    expect(await repo.partiesOfShipments([c.id], companyId)).toMatchObject([{ shipmentId: c.id, customer: "ningbo tools", typed: [{ result: "match" }, { result: "possible_match" }] }]);
    expect(await repo.partiesOfShipments([c.id], randomUUID())).toEqual([]);
    expect(await repo.typedOf([names(c)], randomUUID())).toEqual(new Map());
  });

  // Review 2, R2-M1: this test used to pin a manager's clear on WEEK 49 as "the newest of the name, so it counts on WEEK 48's
  // shipments too". A clear after a match is now the cleared shipments' own: WEEK 48 keeps its match.
  it("keeps counting the name's match when the shipment it was recorded on is deleted, and a manager's clear on another sailing clears that sailing's shipments only", async () => {
    const companyId = randomUUID();
    const [week48, week49] = [await newSailing(companyId, "WEEK 48"), await newSailing(companyId, "WEEK 49")];
    const a = await newShipment(companyId, { jobNumber: "CZLCLA1", shipper: "Ningbo Tools" });
    const b = await newShipment(companyId, { jobNumber: "CZLCLB2", shipper: "Ningbo Tools" });
    await sailingRepo.link(week48.id, [a.id], companyId, JANA, open);
    await sailingRepo.link(week49.id, [b.id], companyId, JANA, open);
    await repo.recordTyped(week48.id, companyId, write({ partyName: "Ningbo Tools", result: "match", note: "OFAC SDN" }), CANCELLED_STATUS, () => undefined);
    await db.update(shipmentTable).set({ deletedAt: new Date() }).where(eq(shipmentTable.id, a.id));
    expect(counts((await repo.typedOf([names(b)], companyId)).get(b.id)!)).toMatchObject({ result: "match", recordedOn: "CZLCLA1" });
    // A manager's clear on WEEK 49's card, with the reason: WEEK 49's shipment is cleared, WEEK 48's keeps the match.
    await pause();
    await repo.recordTyped(week49.id, companyId, write({ partyName: "Ningbo Tools", note: "Another company of the same name, Yiwu" }), CANCELLED_STATUS, () => undefined);
    const typed = await repo.typedOf([names(a), names(b)], companyId);
    expect(counts(typed.get(a.id)!)).toMatchObject({ result: "match", recordedOn: "CZLCLA1" });
    expect(counts(typed.get(b.id)!)).toMatchObject({ result: "clear", recordedOn: "CZLCLB2", own: true });
  });

  it("keeps WEEK 48's match - and a new house's - after a manager clears WEEK 49's party, and lets a newer hit beat that clear: the review's first scenario", async () => {
    const companyId = randomUUID();
    const [week48, week49, week50] = [await newSailing(companyId, "WEEK 48"), await newSailing(companyId, "WEEK 49"), await newSailing(companyId, "WEEK 50")];
    const listed = await newShipment(companyId, { jobNumber: "CZLCL00000301", shipper: "Ningbo Tools Co" });
    const yiwu = await newShipment(companyId, { jobNumber: "CZLCL00000315", shipper: "Ningbo Tools Co" });
    await sailingRepo.link(week48.id, [listed.id], companyId, JANA, open);
    await sailingRepo.link(week49.id, [yiwu.id], companyId, JANA, open);
    await repo.recordTyped(week48.id, companyId, write({ partyName: "Ningbo Tools Co", result: "match", note: "OFAC SDN" }), CANCELLED_STATUS, () => undefined);
    await pause();
    await repo.recordTyped(week49.id, companyId, write({ partyName: "Ningbo Tools Co", note: "Another company of the same name, Yiwu" }), CANCELLED_STATUS, () => undefined);
    // WEEK 48's card and board mark, and the manager's step at Departed, read its sailing's screening: still the match.
    expect(sailingScreening(await sailingRepo.partiesOf([week48.id], companyId), new Map(), TODAY, CANCELLED_STATUS)).toMatchObject({ hits: 1 });
    expect(sailingScreening(await sailingRepo.partiesOf([week49.id], companyId), new Map(), TODAY, CANCELLED_STATUS)).toMatchObject({ hits: 0, unscreened: 0 });
    // A new house of the name, on no sailing yet: Link shipments and its page read the match.
    const newHouse = await newShipment(companyId, { jobNumber: "CZLCL00000340", shipper: "Ningbo Tools Co" });
    expect(counts((await repo.typedOf([names(newHouse)], companyId)).get(newHouse.id)!)).toMatchObject({ result: "match", recordedOn: "CZLCL00000301" });
    // A newer hit of the name, on WEEK 50: it beats WEEK 49's older clear.
    const later = await newShipment(companyId, { jobNumber: "CZLCL00000360", shipper: "Ningbo Tools Co" });
    await sailingRepo.link(week50.id, [later.id], companyId, JANA, open);
    await pause();
    await repo.recordTyped(week50.id, companyId, write({ partyName: "Ningbo Tools Co", result: "possible_match", note: "Same name as an SDN entry" }), CANCELLED_STATUS, () => undefined);
    expect(sailingScreening(await sailingRepo.partiesOf([week49.id], companyId), new Map(), TODAY, CANCELLED_STATUS)).toMatchObject({ hits: 1 });
  });

  it("keeps a Customer Database company's match on WEEK 52's new house after a manager cleared WEEK 49's party: the review's second scenario", async () => {
    const companyId = randomUUID();
    const [week49, week52] = [await newSailing(companyId, "WEEK 49"), await newSailing(companyId, "WEEK 52")];
    const yiwu = await newShipment(companyId, { jobNumber: "CZLCL00000315", shipper: "Ningbo Tools Co" });
    await sailingRepo.link(week49.id, [yiwu.id], companyId, JANA, open);
    // The listed company matched in the Customer Database on 2 Nov; after it, a manager cleared WEEK 49's party, another company.
    const matched = new Map([["ningbo tools co", [{ id: randomUUID(), companyName: "Ningbo Tools Co", result: "match", screenedAt: "2026-11-02T08:00:00.000Z" }]]]);
    await repo.recordTyped(week49.id, companyId, write({ partyName: "Ningbo Tools Co", note: "Another company: Yiwu" }), CANCELLED_STATUS, () => undefined);
    // WEEK 52's new house types the name for the listed company itself.
    const listed = await newShipment(companyId, { jobNumber: "CZLCL00000340", shipper: "Ningbo Tools Co" });
    await sailingRepo.link(week52.id, [listed.id], companyId, JANA, open);
    expect(sailingScreening(await sailingRepo.partiesOf([week52.id], companyId), new Map(), TODAY, CANCELLED_STATUS, matched)).toMatchObject({ hits: 1, parties: [{ state: "match" }] });
    expect(sailingScreening(await sailingRepo.partiesOf([week49.id], companyId), new Map(), TODAY, CANCELLED_STATUS, matched)).toMatchObject({ hits: 0, parties: [{ state: "clear" }] });
    // A plain user's clear on WEEK 52's card is judged on that house, which shows the company's match.
    let seen: readonly (readonly TypedScreening[])[] = [];
    await expect(
      repo.recordTyped(week52.id, companyId, write({ partyName: "Ningbo Tools Co" }), CANCELLED_STATUS, (onShipments) => {
        seen = onShipments;
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(seen.map((entries) => typedNameScreening("ningbo tools co", entries, matched.get("ningbo tools co")!)?.result)).toEqual(["match"]);
  });
});

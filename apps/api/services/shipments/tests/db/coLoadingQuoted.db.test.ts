import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// Putting a shipment made from a quote on the quote's sailing, and several sailings made at once (Council Outlay 19, step 9),
// against the shipments database. Runs only under `encore test`. The users are a stand-in: theirs is another service.
const people = vi.hoisted(() => ({ users: [] as { id: string; email: string; displayName: string; role: string }[] }));
vi.mock("../../../../lib/companyUsers", async (original) => ({ ...(await original<object>()), companyUsers: async () => people.users, companyUsersWithRoles: async () => people.users }));
vi.mock("../../lib/userName", async (original) => ({ ...(await original<object>()), userNameOf: async () => "Jana" }));

import { db } from "../../db/db";
import { rightNow } from "../../lib/coLoadingClock";
import { sameSailing } from "../../lib/coLoadingSeveral";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentCommentTable } from "../../schemas/shipmentComment.schema";
import { coLoadingQuotedService } from "../../services/coLoadingQuoted.service";

const day = (n: number) => new Date(Date.parse(`${rightNow().day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let companyId: string;
let service: typeof coLoadingServiceTable.$inferSelect;
const EVA = { id: randomUUID(), email: "eva@example.test", displayName: "Eva", role: "user" };
const actor = () => ({ userID: randomUUID(), companyID: companyId, role: "user" });
const facts = { voyage: "", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC" };
const newSailing = async (more: Partial<typeof sailings.$inferInsert> = {}) => (await db.insert(sailings).values({ companyId, serviceId: service.id, vessel: "WEEK 5", ...facts, cutoffDate: day(10), departureDate: day(15), ...more }).returning())[0]!;
const newShipment = async (volume: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) => (await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${Math.random()}`, customer: "Alfa", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", tradeDirection: "Import", totalWeightTons: "1", totalVolumeCbm: volume, ...more }).returning())[0]!;
const quote = (sailingId: string) => ({ quoteNumber: "Q1", data: { serviceType: "Sea LCL", coLoadingServiceId: service.id, coLoadingSailing: { id: sailingId, serviceId: service.id, name: "WEEK 5" } } });
const inBox = async (id: string) => (await repo.boxShipments(id, companyId)).map((s) => s.id);

beforeEach(async () => {
  companyId = randomUUID();
  people.users = [EVA];
  service = (await db.insert(coLoadingServiceTable).values({ companyId, name: "Import", serviceName: "ISHA", direction: "import", mode: "sea_lcl", coordinatorIds: [EVA.id] }).returning())[0]!;
});

describe("a shipment made from a quote that names its sailing", () => {
  it("is in the box, with no note", async () => {
    const [x, s] = [await newSailing(), await newShipment("5")];
    expect(await coLoadingQuotedService.put(s, quote(x.id), actor())).toMatchObject({ linked: true, sailing: "WEEK 5" });
    expect(await inBox(x.id)).toEqual([s.id]);
  });

  it("waits past the cut-off, the reason kept on it and said to the coordinator; its last change is not moved", async () => {
    const [x, s] = [await newSailing({ cutoffDate: day(-1) }), await newShipment("5")];
    expect(await coLoadingQuotedService.put(s, quote(x.id), actor())).toMatchObject({ linked: false, told: true });
    expect(await inBox(x.id)).toEqual([]);
    const [now] = await db.select().from(shipmentTable).where(eq(shipmentTable.id, s.id));
    expect(now!.quotedSailingNote).toBe("Quoted for WEEK 5, not put on it: its cut-off has passed.");
    expect(now!.updatedAt).toEqual(s.updatedAt);
    const [line] = await db.select().from(shipmentCommentTable).where(eq(shipmentCommentTable.shipmentId, s.id));
    expect(line).toMatchObject({ companyId, mentionedUserIds: [EVA.id] });
    // Put on a sailing by hand since: the remark is answered and goes, without moving its last change.
    const next = await newSailing({ vessel: "WEEK 6" });
    expect(await repo.link(next.id, [s.id], companyId, { id: EVA.id, name: "Eva" }, () => "")).toBe("linked");
    const [after] = await db.select().from(shipmentTable).where(eq(shipmentTable.id, s.id));
    expect([after!.quotedSailingNote, after!.updatedAt]).toEqual(["", s.updatedAt]);
  });

  it("does not reach another company's sailing", async () => {
    const x = await newSailing({ companyId: randomUUID() });
    expect(await coLoadingQuotedService.put(await newShipment("5"), quote(x.id), actor())).toMatchObject({ linked: false, note: expect.stringContaining("no longer there") });
    expect((await db.select().from(sailings).where(eq(sailings.id, x.id)))[0]!.deletedAt).toBeNull();
  });

  it("fills the planned box only once when two are made at the same moment", async () => {
    const x = await newSailing();
    // Each fits alone; together they are over the share of the box that is planned.
    const two = [await newShipment("40"), await newShipment("40")];
    const out = await Promise.all(two.map((s) => coLoadingQuotedService.put(s, quote(x.id), actor())));
    expect(out.filter((o) => o!.linked)).toHaveLength(1);
    expect(await inBox(x.id)).toHaveLength(1);
  });
});

it("makes several sailings once, also when two people press at the same moment, without those that are there", async () => {
  const there = await newSailing({ vessel: "MSC Anna", voyage: "1W", departureDate: day(22) });
  const rows = [15, 22, 29].map((n, i) => ({ companyId, serviceId: service.id, vessel: `WEEK ${i + 1}`, ...facts, departureDate: day(n) }));
  const made = await Promise.all([1, 2].map(() => repo.createSeveral(service.id, companyId, rows, sameSailing)));
  expect(made.map((m) => m.length).sort()).toEqual([0, 2]);
  const all = await db.select().from(sailings).where(eq(sailings.serviceId, service.id));
  expect(all.map((s) => s.vessel).sort()).toEqual(["MSC Anna", "WEEK 1", "WEEK 3"]);
  expect(all.some((s) => s.id === there.id)).toBe(true);
});

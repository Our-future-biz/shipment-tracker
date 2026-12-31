import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { answersShown, boxCsv, byReceived, closesSoon, fileName, homeCounts, homeServices, matches, queueCsv, receivedNoBox, sailingsSoon, serviceShown, shipmentMatches, toReceive } from "./agentHome";

type Shipment = interfaces.AgentQueueShipment;
type Sailing = interfaces.AgentSailing;
const today = "2026-12-31";
const ship = (more: Partial<Shipment>): Shipment => ({ id: "s", serviceId: "im", jobNumber: "CZ1", houseBolNumber: "", shipper: "", consignee: "", reference: "", cargoDescription: "", colli: 1, weightKg: 100, volumeCbm: 1, dangerous: false, adr: [], status: "waiting_box", sailing: null, receivedOn: null, confirmedAt: null, ...more });
const sail = (more: Partial<Sailing>) => ({ serviceId: "im", serviceLabel: "Import", direction: "import", stage: "open", cutoffDate: null, departureDate: null, ...more }) as Sailing;
const IMPORT = { id: "im", name: "Import", direction: "import", origin: "", destination: "" };
const EXPORT = { ...IMPORT, id: "ex", name: "Export", direction: "export" };
const queue = (more: object = {}) => ({ services: [], shipments: [] as Shipment[], asked: [], proposals: [], more: false, counts: null, ...more });
const sailings = (more: object = {}) => ({ coming: [] as Sailing[], onTheWater: [] as Sailing[], serviceList: [IMPORT, EXPORT], bookings: [], moreBookings: false, ...more });

describe("the agent's home", () => {
  it("shows the service in the address while the agent has it, else the first; an older API's are read from its lists", () => {
    const list = homeServices(sailings(), null);
    expect([serviceShown(list, "ex")?.id, serviceShown(list, "gone")?.id, serviceShown([], "ex")]).toEqual(["ex", "im", null]);
    const old = homeServices(sailings({ serviceList: undefined, coming: [sail({}), sail({ serviceId: "ex", serviceLabel: "Export", direction: "export" })] }), queue({ services: [{ id: "im", name: "Import", origin: "Shanghai", destination: "Prague" }] }));
    expect(old.map((s) => [s.id, s.direction, s.origin])).toEqual([["im", "import", "Shanghai"], ["ex", "export", ""]]);
  });

  it("counts what is to do on the picked service only", () => {
    const shipments = [ship({}), ship({ receivedOn: today }), ship({ status: "in_box" }), ship({ status: "loaded" }), ship({ status: "short_shipped" }), ship({ serviceId: "other" })];
    const asks = [{ serviceId: "im", status: "asked" }, { serviceId: "im", status: "confirmed" }, { serviceId: "im", status: "refused" }];
    const bookings = [{ serviceId: "ex", status: "waiting" }, { serviceId: "ex", status: "refused" }, { serviceId: "ex", status: "accepted" }];
    const coming = [sail({ cutoffDate: today }), sail({ cutoffDate: "2027-01-07" }), sail({ cutoffDate: "2027-01-08" }), sail({ cutoffDate: "2026-12-30" }), sail({ cutoffDate: today, stage: "closed" }), sail({ cutoffDate: today, departureDate: "2026-12-30" }), sail({})];
    const q = queue({ shipments, asked: asks, proposals: [{ serviceId: "im", status: "waiting" }] });
    const s = sailings({ coming, bookings });
    const read = (service: typeof IMPORT) => homeCounts(service, q, s, today).map((c) => [c.key, c.count]);
    expect(read(IMPORT)).toEqual([["receive", 2], ["box", 2], ["waiting", 2], ["refused", 1], ["closing", 2]]);
    expect(read(EXPORT)).toEqual([["waiting", 1], ["refused", 1], ["closing", 0]]);
    expect(coming.filter((x) => closesSoon(x, today))).toHaveLength(2);
  });

  it("never shows a count that is not read, and says when a list was cut short", () => {
    expect([homeCounts(IMPORT, null, sailings(), today), homeCounts(EXPORT, null, null, today)]).toEqual([[], []]);
    expect(homeCounts(EXPORT, null, sailings(), today)).toHaveLength(3);
    const cut = homeCounts(IMPORT, queue({ more: true, shipments: [ship({})], counts: [{ serviceId: "im", status: "waiting_box", count: 700 }] }), sailings(), today);
    expect(cut.slice(0, 2)).toMatchObject([{ count: 1, atLeast: true }, { count: 700 }]);
  });

  it("tells what is still to receive from what is received and in no box", () => {
    expect([toReceive(ship({})), toReceive(ship({ receivedOn: today })), toReceive(ship({ status: "loaded" }))]).toEqual([true, false, false]);
    expect([receivedNoBox(ship({})), receivedNoBox(ship({ receivedOn: today })), receivedNoBox(ship({ receivedOn: today, status: "in_box" }))]).toEqual([false, true, false]);
  });

  it("filters bookings by the count pressed", () => {
    const list = ["waiting", "asked", "accepted", "confirmed", "refused"].map((status) => ({ status }));
    expect([answersShown(list, "waiting").length, answersShown(list, "refused").length, answersShown(list, null).length]).toEqual([2, 1, 5]);
  });

  it("lists six weeks ahead by what closes, with those past their day; the undated are later", () => {
    const list = [sail({ cutoffDate: "2027-02-11" }), sail({ cutoffDate: "2027-02-12" }), sail({ departureDate: "2026-12-01" }), sail({})];
    expect(sailingsSoon(list, today)).toEqual([list[0], list[2]]);
  });

  it("finds a shipment by job, HBL, shipper or reference, the words in any order", () => {
    const s = ship({ jobNumber: "CZLCL123", houseBolNumber: "HB77", shipper: "Ningbo Tools", reference: "PO-9", sailing: { id: "x", name: "WEEK 2", stage: "open", cutoffDate: null, departureDate: null } });
    for (const said of ["", "lcl123", "hb77", " tools ningbo ", "po-9", "week 2"]) expect(shipmentMatches(s, said), said).toBe(true);
    expect([shipmentMatches(s, "shanghai"), matches("a b", ["a", null])]).toEqual([false, false]);
  });

  it("sorts by the day received, what has not come always last", () => {
    const list = [ship({ id: "none" }), ship({ id: "new", receivedOn: "2026-12-30" }), ship({ id: "old", receivedOn: "2026-12-01" })];
    const ids = (by: "" | "oldest" | "newest") => byReceived(list, by).map((s) => s.id);
    expect([ids(""), ids("oldest"), ids("newest")]).toEqual([["none", "new", "old"], ["old", "new", "none"], ["new", "old", "none"]]);
  });

  it("writes the list and the box as files: no missing figure as 0, other cargo with no name", () => {
    const [head, row] = queueCsv([ship({ weightKg: 1210.5, volumeCbm: 0, receivedOn: "2026-12-25", dangerous: true, adr: ["UN 1263 · class 3"] })]);
    expect(row).toHaveLength(head!.length);
    expect(Object.fromEntries(head!.map((h, i) => [h, row![i]]))).toMatchObject({ Shipment: "CZ1", "Weight (kg)": "1210,5", "Volume (cbm)": "", Received: "2026-12-25", Status: "Waiting for a box", "Dangerous goods": "UN 1263 · class 3" });
    const plan = { contact: "Li Wei", pickup: "1 Harbour Rd", readyOn: "2027-01-05", orderReference: "PO 7", pieces: ["2 × 1", "3 × 2"], notStackable: true, outOfGauge: false };
    const [, planned] = queueCsv([ship({ plan, damage: "Wet", measured: { colli: 9, weightKg: null, volumeCbm: null, at: "", differs: true, accepted: false, toAccept: true } })]);
    expect(Object.fromEntries(head!.map((h, i) => [h, planned![i]]))).toMatchObject({ "Measured colli": "9", "Measured weight (kg)": "", Damage: "Wet", "Shipper contact": "Li Wei", "Cargo ready": "2027-01-05", Pieces: "2 × 1; 3 × 2", "Not stackable": "Yes", "Out of gauge": "" });
    expect(shipmentMatches(ship({ plan }), "po 7")).toBe(true);
    const f = { colli: 2, weightKg: 10, volumeCbm: 1, freightTons: 1 };
    const rows = boxCsv({ own: [{ ...ship({}), ...f, customer: "Our customer", cancelled: false, loadState: "loaded" }], bookings: [{ ...f, jobNumber: "", reference: "PO-9", shipper: "A", consignee: "B", dangerous: false, notCounted: "" }], others: [{ ...f, waiting: true }] } as unknown as interfaces.AgentBox);
    expect(rows.every((r) => r.length === rows[0]!.length)).toBe(true);
    expect(rows.slice(1).map((r) => [r[0], r.at(-1)])).toEqual([["CZ1", "Loaded"], ["PO-9", "Booking waiting"], ["Other cargo", "Booking waiting"]]);
    expect(JSON.stringify(rows)).not.toContain("Our customer");
    expect(fileName("box", 'MSC "A/B" 1', today)).toBe("box-MSC-A-B-1-2026-12-31.csv");
  });
});

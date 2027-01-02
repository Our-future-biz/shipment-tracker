import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { datesMovedNotices, notToldNotices, onePerMasterJob, proposedNotices, type DateMovedRow, type ProposedRow, type ToldRow } from "../lib/trackingBell";
import { exceptionNotice, truckingExceptionNotice, warehouseExceptionNotice } from "../lib/trackingChatNotice";

const names = new Map([["u2", "petr@firma.cz"]]);
const moved = (over: Partial<DateMovedRow> = {}): DateMovedRow => ({
  id: "a1",
  shipmentId: "s1",
  jobNumber: "CZ42",
  field: "estimatedArrival",
  oldValue: "2026-10-09",
  newValue: "2026-10-16",
  changedAt: new Date("2026-11-03T09:12:00Z"),
  userId: "u2",
  ownShipment: true,
  readAt: null,
  ...over,
});

describe("a date that moved", () => {
  it("says what moved, from what to what, and who moved it", () => {
    expect(datesMovedNotices([moved()], names, new Set())).toEqual([
      { key: "moved:s1:2026-11-03", kind: "date_moved", shipmentId: "s1", shipmentIds: ["s1"], jobNumber: "CZ42", title: "ETA moved", text: "09.10.2026 → 16.10.2026", by: "petr@firma.cz", at: "2026-11-03T09:12:00.000Z", unread: true },
    ]);
  });

  it("is one line per shipment per Prague day, the latest winning", () => {
    const rows = [
      moved({ id: "a2", changedAt: new Date("2026-11-03T15:00:00Z"), newValue: "2026-10-20" }),
      moved({ id: "a1", changedAt: new Date("2026-11-03T09:00:00Z") }),
      moved({ id: "a3", field: "estimatedDeparture", changedAt: new Date("2026-11-03T08:00:00Z") }),
      moved({ id: "a0", changedAt: new Date("2026-11-02T09:00:00Z") }),
      moved({ id: "a4", shipmentId: "s2", changedAt: new Date("2026-11-03T09:00:00Z") }),
    ];
    const out = datesMovedNotices(rows, names, new Set());
    expect(out.map((n) => n.key)).toEqual(["moved:s1:2026-11-03", "moved:s1:2026-11-02", "moved:s2:2026-11-03"]);
    expect(out[0]).toMatchObject({ title: "ETD, ETA moved", text: "ETD 09.10.2026 → 16.10.2026 · ETA 09.10.2026 → 20.10.2026", at: "2026-11-03T15:00:00.000Z" });
  });

  // Mock test MJ30-2877: MBL Details saves field by field, and only the last move was told.
  it("says each date moved that day from its first day to its last, and who moved them", () => {
    const at = (hour: string) => new Date(`2026-11-03T${hour}:00:00Z`);
    const etaAgain = moved({ id: "a3", oldValue: "2026-10-16", newValue: "2026-10-20", changedAt: at("11"), readAt: at("10") });
    const etd = moved({ id: "a2", field: "estimatedDeparture", oldValue: "2026-09-01", newValue: "2026-09-02", changedAt: at("09"), userId: "u3", readAt: at("10") });
    const eta = moved({ id: "a1", changedAt: at("08"), readAt: at("10") });
    const both = new Map([...names, ["u3", "Eva"]]);
    expect(datesMovedNotices([etaAgain, etd, eta], both, new Set())).toMatchObject([
      { title: "ETD, ETA moved", text: "ETD 01.09.2026 → 02.09.2026 · ETA 09.10.2026 → 20.10.2026", by: "petr@firma.cz, Eva", unread: true },
    ]);
    // Put back where it was: only the ETD moved, before the tab was opened.
    expect(datesMovedNotices([{ ...etaAgain, newValue: "2026-10-09" }, etd, eta], both, new Set())).toMatchObject([
      { title: "ETD moved", text: "01.09.2026 → 02.09.2026", by: "Eva", at: "2026-11-03T09:00:00.000Z", unread: false },
    ]);
  });

  it("counts more than two dates in the title, and names them all in the text", () => {
    const rows = ["estimatedDeparture", "estimatedArrival", "etaWarehouse"].map((field) => moved({ id: field, field }));
    expect(datesMovedNotices(rows, names, new Set())).toMatchObject([
      { title: "3 dates moved", text: "ETD 09.10.2026 → 16.10.2026 · ETA 09.10.2026 → 16.10.2026 · ETA warehouse 09.10.2026 → 16.10.2026" },
    ]);
  });

  it("is no move for a first filling-in, a clearing or the same day", () => {
    const rows = [moved({ oldValue: null }), moved({ oldValue: "" }), moved({ newValue: null }), moved({ newValue: "2026-10-09" })];
    for (const row of rows) expect(datesMovedNotices([row], names, new Set())).toEqual([]);
  });

  // Mock test MJ30-2876: the bell went on saying the day the ETA had before it was cleared and typed anew.
  it("says the day a date holds after it was cleared and filled in again, on the same day or a later one", () => {
    const refilled = moved({ id: "a3", oldValue: null, newValue: "2027-02-15", changedAt: new Date("2026-11-03T11:00:00Z") });
    const clearing = moved({ id: "a2", oldValue: "2027-02-03", newValue: null, changedAt: new Date("2026-11-03T10:00:00Z") });
    const first = moved({ id: "a1", oldValue: "2027-02-01", newValue: "2027-02-03", changedAt: new Date("2026-11-03T09:00:00Z") });
    // The whole day's move, from the day the ETA had in the morning.
    expect(datesMovedNotices([refilled, clearing, first], names, new Set()).map((n) => n.text)).toEqual(["01.02.2027 → 15.02.2027"]);
    const later = { ...refilled, changedAt: new Date("2026-11-04T09:00:00Z") };
    expect(datesMovedNotices([later, clearing, first], names, new Set()).map((n) => n.text)).toEqual(["03.02.2027 → 15.02.2027"]);
    // Cleared and not filled in: the earlier move no longer holds.
    expect(datesMovedNotices([clearing, first], names, new Set())).toEqual([]);
    // Filled in with the day it had: the move before the clearing still holds.
    expect(datesMovedNotices([{ ...refilled, newValue: "2027-02-03" }, clearing, first], names, new Set()).map((n) => n.text)).toEqual(["01.02.2027 → 03.02.2027"]);
  });

  // Mock test MJ30-2877: one save moved the ETD and the ETA, and the bell said either, at random.
  it("says every date one save moved, whichever was read first", () => {
    const eta = moved({ id: "a1", oldValue: "2027-01-25", newValue: "2027-02-01" });
    const etd = moved({ id: "a2", field: "estimatedDeparture", oldValue: "2027-01-10", newValue: "2027-01-11" });
    for (const rows of [[eta, etd], [etd, eta]]) {
      expect(datesMovedNotices(rows, names, new Set())).toMatchObject([{ title: "ETD, ETA moved", text: "ETD 10.01.2027 → 11.01.2027 · ETA 25.01.2027 → 01.02.2027" }]);
    }
  });

  // Fault 88 of MJ31: a move the reader had put back or corrected was still told as the colleague left it.
  it("counts what the reader changed after it, on the same day or a later one, and never tells their own moves alone", () => {
    const own = (over: Partial<DateMovedRow>) => moved({ id: "own", userId: "me", oldValue: "2026-10-16", changedAt: new Date("2026-11-03T10:00:00Z"), ...over });
    const told = (rows: DateMovedRow[]) => datesMovedNotices(rows, new Map([...names, ["me", "Já"]]), new Set(), "me");
    expect(told([own({ newValue: "2026-10-09" }), moved()])).toEqual([]);
    expect(told([own({ newValue: "2026-10-09", changedAt: new Date("2026-11-05T10:00:00Z") }), moved()])).toEqual([]);
    expect(told([own({ newValue: "2026-10-20" }), moved()])).toMatchObject([{ text: "09.10.2026 → 20.10.2026", by: "petr@firma.cz, Já", at: "2026-11-03T09:12:00.000Z" }]);
    expect(told([own({})])).toEqual([]);
    // Moved by the reader first, then by the colleague: from what the reader left.
    expect(told([moved(), own({ oldValue: "2026-10-01", newValue: "2026-10-09", changedAt: new Date("2026-11-03T08:00:00Z") })])).toMatchObject([{ text: "09.10.2026 → 16.10.2026", by: "petr@firma.cz" }]);
  });

  it("reaches the sales person from 3 days, or once the customer was told a date", () => {
    const sales = (newValue: string) => moved({ ownShipment: false, newValue });
    expect(datesMovedNotices([sales("2026-10-11")], names, new Set())).toEqual([]);
    expect(datesMovedNotices([sales("2026-10-12")], names, new Set())).toHaveLength(1);
    expect(datesMovedNotices([sales("2026-10-06")], names, new Set())).toHaveLength(1);
    expect(datesMovedNotices([sales("2026-10-11")], names, new Set(["s1"]))).toHaveLength(1);
  });

  it("is read once the Tracking tab was opened after it", () => {
    expect(datesMovedNotices([moved({ readAt: new Date("2026-11-03T10:00:00Z") })], names, new Set())[0]!.unread).toBe(false);
    expect(datesMovedNotices([moved({ readAt: new Date("2026-11-03T08:00:00Z") })], names, new Set())[0]!.unread).toBe(true);
  });
});

describe("a date to confirm", () => {
  const row: ProposedRow = { id: "e1", shipmentId: "s1", jobNumber: "CZ42", kind: "arrived", source: "carrier", effectField: "actualArrival", effectValue: "2026-10-16", occurredOn: "2026-10-16", createdAt: new Date("2026-10-16T14:30:00Z"), readAt: null };

  it("says which date and who reports it", () => {
    expect(proposedNotices([row])).toMatchObject([{ kind: "to_confirm", title: "ATA to confirm", text: "Arrived 16.10.2026", by: "Carrier", unread: true }]);
  });
});

describe("what the customer wasn't told", () => {
  const row = (over: Partial<ToldRow> = {}): ToldRow => ({
    shipmentId: "s1",
    jobNumber: "CZ42",
    noticeAt: new Date("2026-10-01T10:00:00Z"),
    readAt: null,
    etaPod: "2026-10-09",
    etaWarehouse: null,
    plannedDelivery: null,
    estimatedArrival: "2026-10-16",
    actualArrival: null,
    etaWarehouseNow: null,
    warehouseReceivedDate: null,
    plannedDeliveryDate: null,
    actualDeliveryDate: null,
    ...over,
  });

  it("says what was told and what it is now, timed by the move", () => {
    const lastChange = new Map([["s1:estimatedArrival", new Date("2026-11-03T09:00:00Z")]]);
    expect(notToldNotices([row()], lastChange)).toEqual([
      { key: "not_told:s1", kind: "not_told", shipmentId: "s1", shipmentIds: ["s1"], jobNumber: "CZ42", title: "Customer not told", text: "ETA: told 09.10.2026, now 16.10.2026", by: "", at: "2026-11-03T09:00:00.000Z", unread: true },
    ]);
  });

  it("is nothing while the dates stand", () => {
    expect(notToldNotices([row({ estimatedArrival: "2026-10-09" })], new Map())).toEqual([]);
  });

  it("compares the warehouse date with today's, not the one told", () => {
    expect(notToldNotices([row({ estimatedArrival: "2026-10-09", etaWarehouse: "2026-10-12", etaWarehouseNow: "2026-10-12" })], new Map())).toEqual([]);
    expect(notToldNotices([row({ estimatedArrival: "2026-10-09", etaWarehouse: "2026-10-12", etaWarehouseNow: "2026-10-20" })], new Map())).toHaveLength(1);
  });

  it("is new again when the date moves after the tab was opened", () => {
    const lastChange = new Map([["s1:estimatedArrival", new Date("2026-11-03T09:00:00Z")]]);
    expect(notToldNotices([row({ readAt: new Date("2026-11-04T09:00:00Z") })], lastChange)[0]!.unread).toBe(false);
    expect(notToldNotices([row({ readAt: new Date("2026-11-02T09:00:00Z") })], lastChange)[0]!.unread).toBe(true);
  });
});

describe("an exception's chat line", () => {
  const JAN = { id: "u1", email: "jan@firma.cz", displayName: "Jan" };
  const EVA = { id: "u2", email: "eva@firma.cz", displayName: "Eva" };
  const exception = { label: "Rolled", day: "2026-11-05", note: "No space" };

  it("says what and why, tagging the shipment's people", () => {
    const out = exceptionNotice({ personInCharge: "jan@firma.cz", holidayCover: "eva@firma.cz — Eva" }, [JAN, EVA], exception, "other");
    expect(out.message).toBe("Rolled since 05.11.2026: No space\n@Jan @Eva");
    expect(out.tagged).toEqual([JAN, EVA]);
  });

  it("doesn't tag the one who reported it", () => {
    const out = exceptionNotice({ personInCharge: "jan@firma.cz", holidayCover: "" }, [JAN, EVA], exception, "u1");
    expect(out.message).toBe("Rolled since 05.11.2026: No space");
    expect(out.tagged).toEqual([]);
  });
});

// Owl Council 2, W3 / S4: damage, short and over at the warehouse were told to nobody.
describe("a warehouse exception in the shipment's chat", () => {
  const JAN = { id: "u1", email: "jan@firma.cz", displayName: "Jan" };
  const EVA = { id: "u2", email: "eva@firma.cz", displayName: "Eva" };
  const SALES = { id: "u9", email: "sales@firma.cz", displayName: "Sára" };
  const e = { type: "Short", pieces: 3, note: " 3 cartons missing ", container: "MSKU 611 902-7", ref: "WCZ2026000007", held: true };

  it("says what, where and that the cargo is on hold, tagging the Person in Charge, the Holiday Cover and the Sales Person", () => {
    const out = warehouseExceptionNotice({ personInCharge: "jan@firma.cz", holidayCover: "eva@firma.cz — Eva", salesPerson: "sales@firma.cz" }, [JAN, EVA, SALES], e, "gate-user");
    expect(out.message).toBe(
      [
        "Warehouse exception: Short 3 colli on WCZ2026000007, container MSKU 611 902-7 — 3 cartons missing",
        "The cargo is on hold at the warehouse until the exception is resolved. Tell the customer, and mind the claim period to the carrier.",
        "@Jan @Eva @Sára",
      ].join("\n"),
    );
    expect(out.tagged).toEqual([JAN, EVA, SALES]);
  });

  it("tags nobody twice and never the one who recorded it; says so when the cargo has left", () => {
    const out = warehouseExceptionNotice({ personInCharge: "jan@firma.cz", holidayCover: "", salesPerson: "jan@firma.cz" }, [JAN, EVA], { ...e, note: "", container: "", held: false }, EVA.id);
    expect(out.tagged).toEqual([JAN]);
    expect(out.message.split("\n")[0]).toBe("Warehouse exception: Short 3 colli on WCZ2026000007");
    expect(out.message).toMatch(/Recorded after the cargo left the warehouse/);
    expect(warehouseExceptionNotice({ personInCharge: "jan@firma.cz", holidayCover: "" }, [JAN], e, JAN.id).tagged).toEqual([]);
  });
});

// Owl Council 3, S5: a damage, a shortage or a failed delivery recorded in Trucking stayed in Trucking.
describe("a Trucking exception in the shipment's chat", () => {
  const JAN = { id: "u1", email: "jan@firma.cz", displayName: "Jan" };
  const EVA = { id: "u2", email: "eva@firma.cz", displayName: "Eva" };
  const SALES = { id: "u9", email: "sales@firma.cz", displayName: "Sára" };
  const job = { personInCharge: "jan@firma.cz", holidayCover: "eva@firma.cz — Eva", salesPerson: "sales@firma.cz", tradeDirection: "Import", freightMode: "Sea Freight", department: "" };
  const e = { kind: "DAMAGE", label: "Damage", consignmentRef: "TCZ2026000017", pieces: 2, note: " two cartons crushed ", claim: "opened" as const };

  it("says what happened on which consignment, that a cargo claim is opened, tagging the job's people", () => {
    const out = truckingExceptionNotice(job, [JAN, EVA, SALES], e, "dispatcher");
    expect(out.message).toBe(
      [
        "Trucking exception on TCZ2026000017: Damage, 2 colli — two cartons crushed",
        "A cargo claim is opened on the job (Claim tab). Tell the customer, and notify the carrier within the claim period.",
        "@Jan @Eva @Sára",
      ].join("\n"),
    );
    expect(out.tagged).toEqual([JAN, EVA, SALES]);
  });

  it("on a road job tells them to notify the haulier (Council Outlay 16, F15)", () => {
    const road = { ...job, tradeDirection: "Domestic", freightMode: "" };
    for (const claim of ["opened", "joined"] as const) expect(truckingExceptionNotice(road, [JAN], { ...e, claim }, "x").message).toContain("notify the haulier within the claim period");
  });

  it("says when it joined the job's open claim, and what an exception with no claim means", () => {
    expect(truckingExceptionNotice(job, [JAN], { ...e, claim: "joined" }, "x").message.split("\n")[1]).toBe(
      "Added to the job's open cargo claim (Claim tab). Tell the customer, and notify the carrier within the claim period.",
    );
    const waiting = truckingExceptionNotice(job, [JAN], { ...e, kind: "WAITING_TIME", label: "Waiting time 45 min", pieces: null, note: "", claim: null }, "x");
    expect(waiting.message.split("\n").slice(0, 2)).toEqual(["Trucking exception on TCZ2026000017: Waiting time 45 min", "Tell the customer if it changes the delivery. Trucking decides who pays for it."]);
  });

  it("never tags the one who recorded it, nor anyone twice", () => {
    expect(truckingExceptionNotice({ ...job, holidayCover: "", salesPerson: "jan@firma.cz" }, [JAN, EVA], e, EVA.id).tagged).toEqual([JAN]);
    expect(truckingExceptionNotice({ ...job, holidayCover: "", salesPerson: "" }, [JAN], e, JAN.id).tagged).toEqual([]);
  });
});

describe("one line for a master job (Council Outlay 17, S8)", () => {
  const masterJobs = new Map([["s1", { id: "m1", mczNumber: "MCZ42" }], ["s2", { id: "m1", mczNumber: "MCZ42" }], ["s3", { id: "m2", mczNumber: "MCZ43" }]]);
  const lines = (...rows: Partial<DateMovedRow>[]) => onePerMasterJob(datesMovedNotices(rows.map(moved), names, new Set()), masterJobs);

  it("says the same move of its shipments once, new while any of them is", () => {
    const [line, ...rest] = lines({}, { id: "a2", shipmentId: "s2", jobNumber: "CZ43", readAt: new Date("2026-11-04T00:00:00Z") });
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ jobNumber: "MCZ42", jobNumbers: ["CZ42", "CZ43"], masterJobId: "m1", shipmentIds: ["s1", "s2"], title: "ETA moved", text: "09.10.2026 → 16.10.2026 · 2 shipments", unread: true });
  });

  it("keeps apart another move, another day, another master job and a shipment on none", () => {
    expect(lines({}, { shipmentId: "s2", newValue: "2026-10-18" })).toHaveLength(2);
    expect(lines({}, { shipmentId: "s2", changedAt: new Date("2026-11-04T09:12:00Z") })).toHaveLength(2);
    expect(lines({}, { shipmentId: "s3" })).toHaveLength(2);
    expect(lines({}, { shipmentId: "s9", jobNumber: "CZ99" }).map((n) => n.jobNumber)).toEqual(["CZ42", "CZ99"]);
  });
});

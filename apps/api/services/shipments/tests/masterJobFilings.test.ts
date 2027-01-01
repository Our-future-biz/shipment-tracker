import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { cutoffsOf, opsDay, type CutoffJob } from "../lib/managersCockpit";
import { filedFor, masterJobFilings, nextDeadline, otherShip, stillSent, taskOfFiling, type FilingHouse, type FilingMasterJob, type SentFiling } from "../lib/masterJobFilings";

// The filings of a master job, once for all its shipments, and its next deadline (Council Outlay 17, E1 and E3).

// Wednesday, 11:00 in Prague.
const DAY = opsDay(new Date("2026-12-30T10:00:00Z"));
const mj = (over: Partial<FilingMasterJob> = {}): FilingMasterJob => ({
  freightMode: "Sea Freight",
  tradeDirection: "Export",
  vessel: "MSC ANNA",
  voyage: "445W",
  estimatedDeparture: "2027-01-12",
  actualDeparture: null,
  actualArrival: null,
  closingDate: null,
  closingTime: "",
  vgmClosing: "2027-01-08",
  vgmClosingTime: "12:00",
  siClosing: "2026-12-30",
  siClosingTime: "14:30",
  amsDeadline: null,
  amsDeadlineTime: "",
  isfDeadline: null,
  isfDeadlineTime: "",
  ...over,
});
const house = (id: string, over: Partial<FilingHouse> = {}): FilingHouse => ({ id, jobNumber: `CZLCL${id}`, tradeDirection: "Export", freightMode: "Sea Freight", department: "", vgm: "", ams: "", isf: "", warehouseReceivedDate: null, ...over });
const sent = (over: Partial<SentFiling> = {}): SentFiling => ({ id: "f1", filing: "siClosing", dueDate: "2026-12-30", dueTime: "14:30", vessel: "MSC Anna", voyage: "445w", shipmentIds: ["1", "2"], sentByName: "Eva", createdAt: new Date("2026-12-30T09:00:00Z"), ...over });
const HOUSES = [house("1"), house("2")];
const states = (...args: Parameters<typeof masterJobFilings>) => masterJobFilings(...args).map((f) => [f.name, f.state]);

describe("the filings of a master job", () => {
  it("asks an export for its VGM and SI, with the time left on the last day", () => {
    const [vgm, si, ...rest] = masterJobFilings(mj(), HOUSES, [], DAY);
    expect(rest).toEqual([]);
    expect(vgm).toMatchObject({ name: "VGM", state: "open", due: "ahead", days: 9, minutesLeft: null });
    expect(si).toMatchObject({ name: "SI", date: "2026-12-30", time: "14:30", due: "urgent", days: 0, minutesLeft: 210, sent: null });
    expect(masterJobFilings(mj({ siClosingTime: "10:00" }), HOUSES, [], DAY)[1]).toMatchObject({ due: "missed", minutesLeft: null });
    expect(masterJobFilings(mj({ vgmClosing: null }), HOUSES, [], DAY)[0]).toMatchObject({ date: null, due: null, state: "open" });
  });

  it("holds as sent only as it is shown: for the same ship and shipments, and once it has left", () => {
    expect(stillSent("siClosing", mj(), HOUSES, [sent()])).toBe(true);
    expect(stillSent("vgmClosing", mj(), HOUSES, [sent()])).toBe(false);
    expect(stillSent("siClosing", mj(), [...HOUSES, house("3")], [sent()])).toBe(false);
    expect(stillSent("siClosing", mj({ vessel: "MSC BELLA" }), HOUSES, [sent()])).toBe(false);
    expect(stillSent("siClosing", mj({ actualDeparture: "2027-01-12" }), [house("1")], [sent()])).toBe(true);
  });

  it("shows an import only what has a deadline, and AMS or ISF once a shipment waits for it", () => {
    const none = { tradeDirection: "Import", vgmClosing: null, siClosing: null };
    expect(masterJobFilings(mj(none), HOUSES, [], DAY)).toEqual([]);
    expect(states(mj({ ...none, siClosing: "2027-01-05" }), HOUSES, [], DAY)).toEqual([["SI", "open"]]);
    const [ams] = masterJobFilings(mj(none), [house("1", { ams: "Pending" }), house("2")], [], DAY);
    // Four working days before Tuesday 12 January.
    expect(ams).toMatchObject({ name: "AMS", workedOut: true, date: "2027-01-06" });
    expect(masterJobFilings(mj({ ...none, amsDeadline: "2027-01-07" }), [house("1", { ams: "Pending" })], [], DAY)[0]).toMatchObject({ workedOut: false, date: "2027-01-07" });
  });

  it("has a shipping instruction alone by rail, and nothing by air or road", () => {
    expect(states(mj({ freightMode: "Rail Freight" }), HOUSES, [], DAY)).toEqual([["SI", "open"]]);
    expect(masterJobFilings(mj({ freightMode: "Air Freight" }), HOUSES, [], DAY)).toEqual([]);
    expect(masterJobFilings(mj({ freightMode: "Road Freight" }), HOUSES, [], DAY)).toEqual([]);
  });

  it("needs no VGM when every shipment says so, but the SI whatever they say", () => {
    expect(states(mj(), [house("1", { vgm: "Customer" }), house("2", { vgm: "Confirmed" })], [], DAY)).toEqual([["VGM", "not_needed"], ["SI", "open"]]);
    expect(states(mj(), [house("1", { vgm: "Customer" }), house("2")], [], DAY)[0]).toEqual(["VGM", "open"]);
    expect(states(mj(), [], [], DAY)[0]).toEqual(["VGM", "open"]);
  });

  it("stands once sent, also when the closing moves, and says when it was sent late", () => {
    const si = (over: object, s: Partial<SentFiling> = {}) => masterJobFilings(mj(over), HOUSES, [sent(s)], DAY)[1]!;
    expect(si({ siClosing: "2027-01-03" })).toMatchObject({ state: "sent", why: "", sent: { byName: "Eva", late: false, shipments: 2 } });
    expect(si({}, { createdAt: new Date("2026-12-30T13:31:00Z") }).sent!.late).toBe(true);
    expect(si({}, { createdAt: new Date("2026-12-30T13:30:00Z") }).sent!.late).toBe(false);
    expect(si({}, { dueDate: null }).sent!.late).toBe(false);
  });

  it("has to be sent again for another vessel or other cargo, and says why; not once it has left", () => {
    const again = (over: object, houses = HOUSES) => masterJobFilings(mj(over), houses, [sent()], DAY, (id) => (id === "2" ? "CZLCL2" : ""))[1]!;
    expect(again({ vessel: "Ever Given" })).toMatchObject({ state: "again", why: "Sent for MSC Anna 445w, it now goes with Ever Given 445W" });
    expect(again({}, [...HOUSES, house("3")]).why).toBe("CZLCL3 came into the box after it was sent");
    expect(again({}, [HOUSES[0]!]).why).toBe("CZLCL2 is no longer in the box it was sent for");
    expect(again({}, [HOUSES[1]!]).why).toBe("1 shipment is no longer in the box it was sent for");
    expect(again({ actualDeparture: "2027-01-12" }, [HOUSES[0]!]).state).toBe("sent");
    expect(states(mj({ actualDeparture: "2026-12-29" }), HOUSES, [], DAY)[1]).toEqual(["SI", "left"]);
  });

  it("takes a ship not named, or named only by its week, for no other ship", () => {
    const ship = (vessel: string, voyage = "") => ({ vessel, voyage });
    expect(otherShip(ship("MSC  anna ", "445w"), ship("MSC Anna", "445W"))).toBe(false);
    expect(otherShip(ship(""), ship("MSC Anna", "445W"))).toBe(false);
    expect(otherShip(ship("WEEK 2"), ship("MSC Anna", "445W"))).toBe(false);
    expect(otherShip(ship("MSC Anna", "445W"), ship("MSC Anna", "446W"))).toBe(true);
  });
});

describe("what a sent filing does for a shipment", () => {
  it("is filed for those in the box then, on the same ship", () => {
    const now = { vessel: "MSC ANNA", voyage: "445W" };
    expect(filedFor("1", [sent()], now)).toEqual(["siClosing"]);
    expect(filedFor("3", [sent()], now)).toEqual([]);
    expect(filedFor("1", [sent()], { vessel: "Ever Given", voyage: "1" })).toEqual([]);
  });

  it("quiets its cut-off and no other", () => {
    const job = { ...mj(), department: "", shippingInstructions: "", vgm: "", ams: "", isf: "", status: "", actualDeliveryDate: null, warehouseReceivedDate: null, vgmClosing: "2026-12-31" } as unknown as CutoffJob;
    const keys = (filed?: CutoffJob["filed"]) => cutoffsOf({ ...job, filed }, DAY, null).map((c) => c.key);
    expect(keys()).toEqual(expect.arrayContaining(["vgmClosing", "siClosing"]));
    expect(keys(["siClosing"])).toEqual(["vgmClosing"]);
  });

  it("ticks the checklist of an export that has the task", () => {
    expect(taskOfFiling("siClosing", house("1"))).toBe("exp_si_filed");
    expect(taskOfFiling("vgmClosing", house("1", { vgm: "Confirmed" }))).toBe("exp_vgm_filed");
    expect(taskOfFiling("vgmClosing", house("1", { vgm: "Customer" }))).toBeNull();
    expect(taskOfFiling("amsDeadline", house("1"))).toBeNull();
    expect(taskOfFiling("amsDeadline", house("1", { ams: "Pending" }))).toBe("exp_ams_filed");
    expect(taskOfFiling("isfDeadline", house("1", { isf: "Pending" }))).toBeNull();
    expect(taskOfFiling("siClosing", house("1", { tradeDirection: "Import" }))).toBeNull();
    expect(taskOfFiling("vgmClosing", house("1", { freightMode: "Rail Freight" }))).toBeNull();
  });
});

describe("the next deadline", () => {
  it("is the earliest one not sent, and moves on once it is", () => {
    expect(nextDeadline(mj(), HOUSES, [], DAY)).toEqual({ key: "siClosing", date: "2026-12-30", time: "14:30", days: 0, state: "urgent" });
    expect(nextDeadline(mj(), HOUSES, [sent()], DAY)).toMatchObject({ key: "vgmClosing", state: "ahead" });
    expect(nextDeadline(mj({ vgmClosing: null }), HOUSES, [sent()], DAY)).toBeNull();
    expect(nextDeadline(mj({ actualDeparture: "2026-12-30" }), HOUSES, [], DAY)).toBeNull();
  });

  it("names the Closing while cargo is still to come, never as missed", () => {
    const closing = (over: object, houses = HOUSES) => nextDeadline(mj({ vgmClosing: null, siClosing: null, closingDate: "2027-01-04", closingTime: "12:00", ...over }), houses, [], DAY);
    expect(closing({})).toMatchObject({ key: "closingDate", time: "12:00" });
    expect(closing({}, HOUSES.map((h) => ({ ...h, warehouseReceivedDate: "2026-12-29" })))).toBeNull();
    expect(closing({ closingDate: "2026-12-29" })).toBeNull();
  });

  it("keeps a missed filing until the ETD passed", () => {
    const missed = { siClosing: "2026-12-28", siClosingTime: "" };
    expect(nextDeadline(mj(missed), HOUSES, [], DAY)).toMatchObject({ key: "siClosing", state: "missed", days: -2 });
  });
});

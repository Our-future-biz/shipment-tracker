import { describe, expect, it } from "vitest";
import { bookedRows, toConfirmCount, changedSinceSeen, customerLists, datesChangedRows, departureAt, leftBehindRows, noticeSubject, notToldCount, recordRefusal, rolledRows, sailedRows, sailingsNowOf, sameThingSince, type NoticeLink, type StandingLink, type ToldNotice } from "../lib/coLoadingNotices";

const at = (iso: string) => new Date(iso);
const CANCELLED = "Cancelled Shipment";
const NO_DATES = { departureDate: null, hasSailed: false, changes: [] };
const link = (shipmentId: string, more: Partial<NoticeLink> = {}): NoticeLink => ({
  shipmentId,
  jobNumber: `CZ${shipmentId}`,
  customer: `Customer ${shipmentId}`,
  status: "Booked [IMP]",
  linkedAt: at("2026-11-20T08:00:00Z"),
  removedAt: null,
  removedReason: "",
  removedNote: "",
  movedTo: "",
  ...more,
});
const told = (shipmentId: string, iso: string, more: Partial<ToldNotice> = {}): ToldNotice => ({ shipmentId, toldAt: at(iso), toldByName: "Jana", channel: "email", ...more });

describe("a sailing's customer notices (Council Outlay 14, C6)", () => {
  it("lists the shipments on the sailing with who told their customers it sailed", () => {
    const rows = sailedRows(
      [link("2"), link("1"), link("3", { status: CANCELLED }), link("4", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "removed" })],
      // Told before it was linked here (on an earlier sailing): that does not count.
      [told("1", "2026-11-22T09:00:00Z"), told("1", "2026-11-23T09:00:00Z", { toldByName: "Petr", channel: "phone" }), told("2", "2026-11-19T09:00:00Z")],
      CANCELLED,
    );
    expect(rows.map((r) => r.jobNumber)).toEqual(["CZ1", "CZ2"]);
    expect(rows[0]!.told).toEqual({ at: "2026-11-23T09:00:00.000Z", byName: "Petr", channel: "phone" });
    expect(rows[1]!.told).toBeNull();
  });

  it("lists each shipment moved on once, by its last move, with who told its customer since", () => {
    const rows = rolledRows(
      [
        link("1", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedTo: "WEEK 52" }),
        link("1", { linkedAt: at("2026-11-22T08:00:00Z"), removedAt: at("2026-11-23T08:00:00Z"), removedReason: "moved", removedNote: "Late cargo", movedTo: "WEEK 53" }),
        link("2", { removedAt: at("2026-11-22T10:00:00Z"), removedReason: "moved", movedTo: "WEEK 52" }),
        link("3", { removedAt: at("2026-11-22T10:00:00Z"), removedReason: "removed" }),
        link("4"),
      ],
      [told("1", "2026-11-22T09:00:00Z"), told("2", "2026-11-22T11:00:00Z")],
      CANCELLED,
    );
    expect(rows.map((r) => [r.jobNumber, r.movedTo, r.reason])).toEqual([
      ["CZ1", "WEEK 53", "Late cargo"],
      ["CZ2", "WEEK 52", ""],
    ]);
    // Moved away and put back on this sailing since: not rolled from it.
    expect(rolledRows([link("5", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", movedTo: "WEEK 52" }), link("5", { linkedAt: at("2026-11-22T08:00:00Z") })], [], CANCELLED)).toEqual([]);
    // Told after the first move, not since the last one: still to tell.
    expect(rows[0]!.told).toBeNull();
    expect(rows[1]!.told?.byName).toBe("Jana");
  });

  it("keeps who told of a move when the shipment is moved on again and told of that too", () => {
    const first = link("1", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", movedTo: "WEEK 52" });
    const second = link("1", { linkedAt: at("2026-11-21T08:00:00Z"), removedAt: at("2026-11-23T08:00:00Z"), removedReason: "moved", movedTo: "WEEK 53" });
    const ofFirst = told("1", "2026-11-21T09:00:00Z");
    const ofSecond = told("1", "2026-11-23T09:00:00Z", { toldByName: "Petr", channel: "phone" });
    // As the repository reads them, the latest first.
    const both = [ofSecond, ofFirst];
    expect(rolledRows([first], both, CANCELLED)[0]!.told).toEqual({ at: "2026-11-21T09:00:00.000Z", byName: "Jana", channel: "email" });
    expect(rolledRows([second], both, CANCELLED)[0]!.told).toEqual({ at: "2026-11-23T09:00:00.000Z", byName: "Petr", channel: "phone" });
    // Told of the first move only: the second is still to tell.
    expect(rolledRows([second], [ofFirst], CANCELLED)[0]!.told).toBeNull();
    // Told of the later move only: they know where the cargo is now, so nothing is left to tell of the first.
    expect(rolledRows([first], [ofSecond], CANCELLED)[0]!.told).toMatchObject({ channel: "phone" });
  });

  it("lists a shipment moved on again with the sailing it is on now, and to be told again on both sailings' lists (system-31 no. 199)", () => {
    const secondMove = at("2026-11-23T08:00:00Z");
    const onNow = { name: "WEEK 1", since: secondMove };
    const first = link("1", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", removedNote: "Box full", movedTo: "WEEK 53", onNow });
    const second = link("1", { linkedAt: at("2026-11-21T08:00:00Z"), removedAt: secondMove, removedReason: "moved", movedTo: "WEEK 1", onNow });
    const ofFirst = told("1", "2026-11-21T09:00:00Z");
    const [row] = rolledRows([first], [ofFirst], CANCELLED);
    expect(row).toMatchObject({ movedTo: "WEEK 1", movedAt: secondMove.toISOString(), reason: "Box full", told: null });
    expect(noticeSubject("rolled", "WEEK 52", row!)).toBe("Rolled from WEEK 52 to WEEK 1: Box full");
    // Counted as listed, on either sailing; told since the second move, they are told on both.
    for (const l of [first, second]) {
      expect(notToldCount(customerLists([l], [{ ...ofFirst, kind: "rolled" }], NO_DATES, CANCELLED), false)).toBe(1);
      expect(notToldCount(customerLists([l], [{ ...ofFirst, kind: "rolled" }, told("1", "2026-11-23T09:00:00Z", { kind: "rolled" })], NO_DATES, CANCELLED), false)).toBe(0);
    }
    // Moved once: told since that move, as before.
    expect(rolledRows([link("1", { removedAt: secondMove, removedReason: "moved", movedTo: "WEEK 1", onNow })], [told("1", "2026-11-23T08:30:00Z")], CANCELLED)[0]!.told).not.toBeNull();
    // On no sailing now: where it went from here, told since then.
    expect(rolledRows([{ ...first, onNow: undefined }], [ofFirst], CANCELLED)[0]).toMatchObject({ movedTo: "WEEK 53", told: { byName: "Jana" } });
  });

  describe("taken off by hand", () => {
    const OFF = "2026-11-22T08:00:00Z";
    const off = (more: Partial<NoticeLink> = {}) => link("1", { removedAt: at(OFF), removedReason: "removed", removedNote: "No papers", ...more });
    const confirmed = told("1", "2026-11-21T09:00:00Z", { kind: "booking_confirmed" });
    const lists = (links: NoticeLink[], notices: ToldNotice[]) => customerLists(links, notices, NO_DATES, CANCELLED);

    it("lists the one whose customer was told of this sailing, until they are told", () => {
      const [row] = lists([off()], [confirmed]).rolled;
      expect(row).toEqual({ shipmentId: "1", jobNumber: "CZ1", customer: "Customer 1", movedTo: "", reason: "No papers", movedAt: at(OFF).toISOString(), takenOff: true, told: null });
      expect(notToldCount(lists([off()], [confirmed]), false)).toBe(1);
      expect(noticeSubject("rolled", "WEEK 52", row!)).toBe("Taken off WEEK 52, waiting for another sailing: No papers");
      const after = lists([off()], [confirmed, told("1", "2026-11-22T10:00:00Z", { kind: "rolled", toldByName: "Petr" })]);
      expect(after.rolled[0]!.told?.byName).toBe("Petr");
      expect(notToldCount(after, false)).toBe(0);
      for (const kind of ["rolled", "dates_changed", "sailed"]) expect(lists([off()], [{ ...confirmed, kind }]).rolled).toHaveLength(1);
    });

    it("leaves out who was never told of it, was told it was left behind, is back on it or cancelled", () => {
      expect(lists([off()], []).rolled).toEqual([]);
      // A status e-mail is no word of this sailing; nor is a booking on the sailing before.
      expect(lists([off()], [{ ...confirmed, kind: "status" }, told("1", "2026-11-19T09:00:00Z", { kind: "booking_confirmed" })]).rolled).toEqual([]);
      expect(lists([off()], [confirmed, told("1", "2026-11-21T10:00:00Z", { kind: "left_behind" })]).rolled).toEqual([]);
      expect(lists([off(), link("1", { linkedAt: at("2026-11-23T08:00:00Z") })], [confirmed]).rolled).toEqual([]);
      expect(lists([off({ status: CANCELLED })], [confirmed]).rolled).toEqual([]);
      expect(lists([off({ removedReason: "shipment_deleted" })], [confirmed]).rolled).toEqual([]);
    });

    it("is settled by the confirmation on the sailing it is put on next", () => {
      const onNow = { name: "WEEK 1", since: at("2026-11-23T08:00:00Z"), booked: true as const };
      const [row] = lists([off({ onNow })], [confirmed]).rolled;
      expect(row).toMatchObject({ movedTo: "WEEK 1", movedAt: onNow.since.toISOString(), told: null });
      expect(noticeSubject("rolled", "WEEK 52", row!)).toBe("Taken off WEEK 52, now on WEEK 1: No papers");
      expect(lists([off({ onNow })], [confirmed, told("1", "2026-11-23T09:00:00Z", { kind: "booking_confirmed" })]).rolled[0]!.told).not.toBeNull();
    });

    it("goes by the last time it was on the sailing, and lists it once", () => {
      // Moved away, back, and then taken off by hand: one row, as taken off.
      const moved = link("1", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", movedTo: "WEEK 53" });
      const back = off({ linkedAt: at("2026-11-21T12:00:00Z") });
      const again = told("1", "2026-11-21T13:00:00Z", { kind: "rolled" });
      expect(lists([moved, back], [confirmed, again]).rolled).toMatchObject([{ takenOff: true, told: null }]);
      // Told of the move away only: they do not think it is here, and the move is told.
      expect(lists([moved, back], [told("1", "2026-11-21T10:00:00Z", { kind: "rolled" })]).rolled).toMatchObject([{ movedTo: "WEEK 53" }]);
      // Confirmed, taken off, put back unsaid and taken off again: they still think it is here.
      const first = off({ removedAt: at("2026-11-21T12:00:00Z") });
      expect(lists([first, off({ linkedAt: at("2026-11-21T14:00:00Z") })], [confirmed]).rolled).toMatchObject([{ takenOff: true, movedAt: at(OFF).toISOString(), told: null }]);
      // Told it is off in between: nothing new.
      expect(lists([first, off({ linkedAt: at("2026-11-21T14:00:00Z") })], [confirmed, told("1", "2026-11-21T13:00:00Z", { kind: "rolled" })]).rolled).toEqual([]);
    });

    it("does not count as a move: neither where it is now, nor since when a move was told, changes by it", () => {
      const standing = (sailingId: string, linkedAt: string, removedAt: string | null, more: Partial<StandingLink> = {}): StandingLink => ({ shipmentId: "1", sailingId, linkedAt: at(linkedAt), removedAt: removedAt ? at(removedAt) : null, movedToSailingId: null, vessel: `WEEK ${sailingId}`, voyage: "", ...more });
      const a = standing("A", "2026-11-20T08:00:00Z", "2026-11-21T08:00:00Z", { movedToSailingId: "B", removedReason: "moved" });
      const b = standing("B", "2026-11-21T08:00:01Z", OFF, { removedReason: "removed" });
      const c = standing("C", "2026-11-23T08:00:00Z", null, { removedReason: "", toConfirm: true });
      expect(sailingsNowOf([a, b, c]).get("1")).toEqual({ name: "WEEK C", since: c.linkedAt, booked: true });
      expect(sameThingSince("rolled", [a, b, c])).toEqual(c.linkedAt);
      expect(sameThingSince("rolled", [b, c])).toBeNull();
      // On none: what was told of the move before is not what there is to tell now.
      expect(sameThingSince("rolled", [a, b])).toEqual(b.removedAt);
      expect(sameThingSince("rolled", [b])).toEqual(b.removedAt);
    });
  });

  it("reads where a shipment is now, and since when, from its links", () => {
    const standing = (sailingId: string, linkedAt: string, removedAt: string | null, movedToSailingId: string | null): StandingLink => ({ shipmentId: "1", sailingId, linkedAt: at(linkedAt), removedAt: removedAt ? at(removedAt) : null, movedToSailingId, vessel: `WEEK ${sailingId}`, voyage: "" });
    const [a, b, c] = [standing("A", "2026-11-20T08:00:00Z", "2026-11-21T08:00:00Z", "B"), standing("B", "2026-11-21T08:00:01Z", "2026-11-23T08:00:00Z", "C"), standing("C", "2026-11-23T08:00:01Z", null, null)];
    expect(sailingsNowOf([c, a, b])).toEqual(new Map([["1", { name: "WEEK C", since: b.removedAt }]]));
    // Taken off by hand and linked by hand to another sailing than its last move went to: since that link.
    expect(sailingsNowOf([a, c]).get("1")!.since).toEqual(c.linkedAt);
    // By hand, with its booking to confirm: the customer learns of that one from the confirmation, and is not to be told of the old move again.
    expect(sailingsNowOf([a, { ...c, toConfirm: true }]).get("1")!.booked).toBe(true);
    expect(sailingsNowOf([a, b, { ...c, toConfirm: true }]).get("1")!.booked).toBeUndefined();
    const onNow = sailingsNowOf([a, { ...c, toConfirm: true }]).get("1")!;
    expect(rolledRows([link("1", { removedAt: a.removedAt, removedReason: "moved", movedTo: "WEEK B", onNow })], [told("1", "2026-11-21T09:00:00Z")], CANCELLED)[0]!.told).not.toBeNull();
    // Moved, then on none.
    expect(sailingsNowOf([a]).size).toBe(0);
    expect(sameThingSince("rolled", [a, b, c])).toEqual(b.removedAt);
    expect(sameThingSince("rolled", [a])).toEqual(a.removedAt);
    expect(sameThingSince("rolled", [c])).toBeNull();
    expect(sameThingSince("sailed", [a, b, c])).toEqual(c.linkedAt);
    expect(sameThingSince("sailed", [a])).toBeNull();
  });

  it("refuses a recording judged on a list that is out of date, naming who told the customer and when (system-31 no. 192, 199)", () => {
    const sailed = sailedRows([link("1"), link("2")], [told("1", "2026-11-23T09:00:00Z")], CANCELLED);
    expect(changedSinceSeen(["1", "2"], sailed, "sailed", [{ shipmentId: "1" }, { shipmentId: "2" }])).toBe("The customer was told already. CZ1: Jana, 23.11.2026 10:00. Nothing was recorded: record it again if you told them once more.");
    expect(changedSinceSeen(["1", "2"], sailed, "sailed", [{ shipmentId: "1", toldAt: "2026-11-23T09:00:00.000Z" }, { shipmentId: "2" }])).toBeNull();
    const rolled = rolledRows([link("1", { removedAt: at("2026-11-21T08:00:00Z"), removedReason: "moved", movedTo: "WEEK 53" })], [told("1", "2026-11-22T09:00:00Z")], CANCELLED);
    expect(changedSinceSeen(["1"], rolled, "rolled", [{ shipmentId: "1", movedAt: "2026-11-20T08:00:00.000Z" }])).toBe("CZ1: moved on again since the list was read. Nothing was recorded: read the list again.");
    // Told of the same roll meanwhile: not refused here, it gets no second notice.
    expect(changedSinceSeen(["1"], rolled, "rolled", [{ shipmentId: "1", movedAt: "2026-11-21T08:00:00.000Z" }])).toBeNull();
  });

  it("records only shipments that are on the list", () => {
    const rows = sailedRows([link("1"), link("2")], [], CANCELLED);
    expect(recordRefusal(["1", "2"], rows, "sailed")).toBeNull();
    expect(recordRefusal([], rows, "sailed")).toContain("Tick the shipments");
    // The ones that left the list are named, by the sailing's own links.
    expect(recordRefusal(["1", "9"], rows, "sailed", [link("1"), link("9")])).toBe("CZ9: no longer on this list (taken off the sailing, cancelled or not marked Loaded now). Nothing was recorded: read the list again.");
    expect(recordRefusal(["8", "9"], [], "rolled", [link("8"), link("9"), link("9")])).toBe("CZ8, CZ9: no longer on this list (back on this sailing or cancelled). Nothing was recorded: read the list again.");
    expect(recordRefusal(["9"], rows, "sailed")).toContain("A ticked shipment: no longer on this list");
  });

  it("words the notice for the shipment's own record", () => {
    expect(noticeSubject("sailed", "WEEK 51", {})).toBe("Sailed on WEEK 51");
    expect(noticeSubject("rolled", "WEEK 51", { movedTo: "WEEK 52", reason: "Box full" })).toBe("Rolled from WEEK 51 to WEEK 52: Box full");
    expect(noticeSubject("rolled", "WEEK 51", {})).toBe("Rolled from WEEK 51");
  });
});

describe("who was left behind (Council Outlay 19, S1)", () => {
  const short = (id: string, more: Partial<NoticeLink> = {}) => link(id, { loadState: "short_shipped", loadStateAt: at("2026-11-25T08:00:00Z"), shortReason: "no_space", ...more });

  it("lists the Short-shipped ones still on the sailing, told since the mark", () => {
    const rows = leftBehindRows([short("2"), short("1"), link("3", { loadState: "loaded" }), short("4", { status: CANCELLED }), short("5", { removedAt: at("2026-11-26T08:00:00Z") })], [told("1", "2026-11-25T09:00:00Z"), told("2", "2026-11-24T09:00:00Z")], CANCELLED);
    expect(rows.map((r) => [r.jobNumber, r.told?.byName ?? null])).toEqual([
      ["CZ1", "Jana"],
      // Told before it was marked: that was something else.
      ["CZ2", null],
    ]);
    expect(rows[0]!.reason).toBe("No space");
  });
});

describe("whose dates have moved (Council Outlay 19, S2)", () => {
  const change = (from: string, to: string, iso: string) => ({ from, to, changedAt: at(iso) });
  const dates = (departureDate: string | null, changes: ReturnType<typeof change>[], hasSailed = false) => ({ departureDate, changes, hasSailed });
  const status = (id: string, iso: string, more: Partial<ToldNotice> = {}) => told(id, iso, { kind: "status", ...more });
  const list = (links: NoticeLink[], notices: ToldNotice[], d: ReturnType<typeof dates>) => datesChangedRows(links, notices, d, CANCELLED);

  it("reads the departure as it stood when the customer was told", () => {
    const d = dates("2026-12-12", [change("2026-12-05", "2026-12-07", "2026-11-22T08:00:00Z"), change("2026-12-07", "2026-12-12", "2026-11-24T08:00:00Z")]);
    expect(departureAt(d, at("2026-11-21T00:00:00Z"))).toBe("2026-12-05");
    expect(departureAt(d, at("2026-11-23T00:00:00Z"))).toBe("2026-12-07");
    expect(departureAt(d, at("2026-11-25T00:00:00Z"))).toBe("2026-12-12");
    // None yet when they were told: no date was told, so none has moved.
    expect(departureAt(dates("2026-12-12", [change("", "2026-12-12", "2026-11-24T08:00:00Z")]), at("2026-11-21T00:00:00Z"))).toBeNull();
  });

  it("lists a move of 3 days or more, either way, and small moves once they add up to 3", () => {
    const one = [link("1")];
    const was = [status("1", "2026-11-21T08:00:00Z")];
    expect(list(one, was, dates("2026-12-07", [change("2026-12-05", "2026-12-07", "2026-11-22T08:00:00Z")]))).toEqual([]);
    const added = list(one, was, dates("2026-12-08", [change("2026-12-05", "2026-12-07", "2026-11-22T08:00:00Z"), change("2026-12-07", "2026-12-08", "2026-11-23T08:00:00Z")]));
    expect(added).toMatchObject([{ moved: [{ what: "Departure", told: "2026-12-05", now: "2026-12-08" }], movedAt: "2026-11-23T08:00:00.000Z", told: null }]);
    expect(list(one, was, dates("2026-12-02", [change("2026-12-05", "2026-12-02", "2026-11-22T08:00:00Z")]))).toHaveLength(1);
    // Moved back to what they were told: nothing to tell.
    expect(list(one, was, dates("2026-12-05", [change("2026-12-05", "2026-12-12", "2026-11-22T08:00:00Z"), change("2026-12-12", "2026-12-05", "2026-11-23T08:00:00Z")]))).toEqual([]);
  });

  it("lists an ETA that moved from the one told, until the shipment has arrived", () => {
    const d = dates("2026-12-05", []);
    const was = [status("1", "2026-11-21T08:00:00Z", { etaPod: "2027-01-01" })];
    expect(list([link("1", { estimatedArrival: "2027-01-06" })], was, d)).toMatchObject([{ moved: [{ what: "ETA", told: "2027-01-01", now: "2027-01-06" }] }]);
    expect(list([link("1", { estimatedArrival: "2027-01-03" })], was, d)).toEqual([]);
    expect(list([link("1", { estimatedArrival: "2027-01-06", actualArrival: "2027-01-06" })], was, d)).toEqual([]);
  });

  it("does not list a customer just told the sailing's own ETA because the shipment still holds another", () => {
    const d = { ...dates("2026-12-05", []), eta: "2027-01-12" };
    const held = [link("1", { estimatedArrival: "2027-01-02" })];
    for (const kind of ["booking_confirmed", "rolled", "dates_changed"]) expect(list(held, [told("1", "2026-11-21T08:00:00Z", { kind, etaPod: "2027-01-12" })], d).filter((r) => !r.told)).toEqual([]);
    // Told the shipment's own, as a status does, or an ETA the sailing no longer gives: it has moved.
    expect(list(held, [status("1", "2026-11-21T08:00:00Z", { etaPod: "2027-01-12" })], d)).toMatchObject([{ moved: [{ now: "2027-01-02" }] }]);
    expect(list(held, [told("1", "2026-11-21T08:00:00Z", { kind: "rolled", etaPod: "2027-01-08" })], d)).toMatchObject([{ moved: [{ what: "ETA", told: "2027-01-08" }] }]);
  });

  it("gives the sailing's new ETA with a moved departure, not the one the shipment still holds", () => {
    const d = { ...dates("2026-12-12", [change("2026-12-05", "2026-12-12", "2026-11-24T08:00:00Z")]), eta: "2027-01-19" };
    const was = [told("1", "2026-11-21T08:00:00Z", { kind: "booking_confirmed", etaPod: "2027-01-12" })];
    expect(list([link("1", { estimatedArrival: "2027-01-02" })], was, d)).toMatchObject([{ moved: [{ what: "Departure", now: "2026-12-12" }, { what: "ETA", told: "2027-01-12", now: "2027-01-19" }] }]);
  });

  it("leaves out whom nobody told since the shipment was linked, the Short-shipped and the cancelled", () => {
    const moved = dates("2026-12-12", [change("2026-12-05", "2026-12-12", "2026-11-24T08:00:00Z")]);
    const before = status("1", "2026-11-19T08:00:00Z");
    const since = (id: string) => status(id, "2026-11-21T08:00:00Z");
    expect(list([link("1"), link("2", { loadState: "short_shipped" }), link("3", { status: CANCELLED }), link("4")], [before, since("2"), since("3"), told("4", "2026-11-21T08:00:00Z", { kind: "pod_sent" })], moved)).toEqual([]);
  });

  it("once it has sailed leaves a Loaded one to the Sailed list until its customer is told that", () => {
    const moved = dates("2026-12-12", [change("2026-12-05", "2026-12-12", "2026-11-24T08:00:00Z")], true);
    const loaded = [link("1", { loadState: "loaded" })];
    const was = status("1", "2026-11-21T08:00:00Z");
    const lists = customerLists(loaded, [was], moved, CANCELLED);
    expect(lists.datesChanged).toEqual([]);
    expect(notToldCount(lists, true)).toBe(1);
    // Told that it sailed, the day is known.
    expect(notToldCount(customerLists(loaded, [was, told("1", "2026-11-25T08:00:00Z", { kind: "sailed" })], moved, CANCELLED), true)).toBe(0);
  });

  it("stays listed as told once told, and comes back when the dates move again", () => {
    const first = change("2026-12-05", "2026-12-12", "2026-11-22T08:00:00Z");
    const was = status("1", "2026-11-21T08:00:00Z");
    const toldNow = told("1", "2026-11-23T08:00:00Z", { kind: "dates_changed", subject: "New dates of WEEK 51: departure 12.12.2026, was 05.12.2026" });
    expect(list([link("1")], [was, toldNow], dates("2026-12-12", [first]))).toMatchObject([{ told: { byName: "Jana" }, toldWhat: toldNow.subject }]);
    expect(list([link("1")], [was, toldNow], dates("2026-12-20", [first, change("2026-12-12", "2026-12-20", "2026-11-25T08:00:00Z")]))).toMatchObject([{ told: null, moved: [{ told: "2026-12-12", now: "2026-12-20" }] }]);
  });
});

describe("the bookings on a sailing to confirm (Council Outlay 19, S4)", () => {
  const dates = { departureDate: "2026-12-10", hasSailed: false, changes: [{ from: "2026-12-08", to: "2026-12-10", changedAt: at("2026-11-25T08:00:00Z") }] };
  const fresh = { toConfirm: true };

  it("asks only for newly linked ones nobody confirmed; the others are listed and not counted", () => {
    const rows = bookedRows(
      [link("4", fresh), link("1", fresh), link("2", { toConfirm: false }), link("3", fresh), link("5", { ...fresh, status: CANCELLED }), link("6", { ...fresh, loadState: "short_shipped" }), link("7", { ...fresh, removedAt: at("2026-11-21T08:00:00Z") })],
      // 3: confirmed since it was linked; 4: on an earlier sailing, before it was linked here.
      [told("3", "2026-11-21T09:00:00Z"), told("4", "2026-11-19T09:00:00Z")],
      dates,
      CANCELLED,
    );
    expect(rows.map((r) => [r.jobNumber, r.due, r.told?.byName ?? null])).toEqual([
      ["CZ1", true, null],
      ["CZ2", false, null],
      ["CZ3", false, "Jana"],
      ["CZ4", true, null],
    ]);
    expect(rows[0]!.movedAt).toBe("2026-11-25T08:00:00.000Z");
    expect(toConfirmCount({ booked: rows })).toBe(2);
  });

  it("waits for none once the cut-off has passed, and lists none once it has sailed", () => {
    expect(bookedRows([link("1", fresh)], [], { ...dates, cutoffPassed: true }, CANCELLED)).toMatchObject([{ due: false, told: null }]);
    expect(bookedRows([link("1", fresh)], [], { ...dates, hasSailed: true }, CANCELLED)).toEqual([]);
  });

  it("is no customer not told, and a date confirmed that moves by 3 days later is told again", () => {
    const moved = { ...dates, departureDate: "2026-12-15", changes: [{ from: "2026-12-10", to: "2026-12-15", changedAt: at("2026-11-28T08:00:00Z") }] };
    const lists = customerLists([link("1", fresh), link("2", fresh)], [told("1", "2026-11-26T09:00:00Z", { kind: "booking_confirmed" })], moved, CANCELLED);
    expect(lists.booked.map((r) => r.due)).toEqual([false, true]);
    expect(lists.datesChanged.map((r) => [r.shipmentId, r.moved])).toEqual([["1", [{ what: "Departure", told: "2026-12-10", now: "2026-12-15" }]]]);
    expect(notToldCount(lists, false)).toBe(1);
  });

  it("is refused when the departure moved since the list was read, and says what was confirmed", () => {
    const row = bookedRows([link("1", fresh)], [], dates, CANCELLED)[0]!;
    expect(noticeSubject("booking_confirmed", "WEEK 51", row)).toBe("Booking confirmed on WEEK 51");
    expect(changedSinceSeen(["1"], [row], "booking_confirmed", [{ shipmentId: "1", movedAt: row.movedAt }])).toBeNull();
    expect(changedSinceSeen(["1"], [row], "booking_confirmed", [{ shipmentId: "1" }])).toContain("CZ1");
    expect(recordRefusal(["9"], [row], "booking_confirmed", [{ shipmentId: "9", jobNumber: "CZ9" }])).toContain("taken off the sailing, cancelled or marked Short-shipped");
  });
});

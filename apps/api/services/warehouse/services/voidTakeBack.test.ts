import { describe, expect, it } from "vitest";
import { DAY_STAMPS, dayToTakeBack, dayWritten, isTakeBackRow, RELINKED_IN_FLIGHT, relinkedDay, relinkedFrom, relinkedPlate, stampDayRow, stampOf, stampDaysOnRelink, quietTakeBack, stampStands, standingReceivedDay, standingReleasedDay, standingTakeBackResult, TAKE_BACK_STAMP, takeBackOf, takeBackQueued, takeBackRow, takeBackSettledEvent, takeBackWhat, takenBackWhenItLands, typedDayOnSave, typedDayStays, typedReceivedDay } from "./voidTakeBack";

// Test Council S3-04: a void left the stamp's day on the shipment and said "correct it in Shipments" - which
// Shipments refuses every person on a job whose warehouse work is in Warehouse. The gate now takes the
// day back itself. Pure rules; the voids and the delivery are tested with the database (tests/voidTakeBack.test.ts).

const at = (iso: string) => new Date(iso);
const row = (kind: "received" | "released" | "plate", payload: Record<string, string>, status = "sent", createdAt = "2026-11-27T08:00:00Z", id = "r1") => ({
  id,
  kind,
  payload,
  status: status as "sent",
  createdAt: at(createdAt),
});

describe("the day a voided stamp left on its shipment", () => {
  it("is the day of its latest update that was sent", () => {
    expect(dayToTakeBack([row("released", { warehouseReleasedDate: "2026-11-27", plateNumber: "1AB 2345" })])).toEqual({ which: "released", day: "2026-11-27", rowIds: ["r1"], since: "2026-11-27T08:00:00.000Z" });
    // A receipt whose day a manager moved earlier (R28): the later row's day is the one on the shipment.
    expect(
      dayToTakeBack([
        row("received", { warehouseReceivedDate: "2026-11-26" }, "sent", "2026-11-27T09:00:00Z", "r2"),
        row("received", { warehouseReceivedDate: "2026-11-27" }, "sent", "2026-11-27T08:00:00Z", "r1"),
      ]),
    ).toEqual({ which: "received", day: "2026-11-26", rowIds: ["r1", "r2"], since: "2026-11-27T08:00:00.000Z" });
  });

  it("is none when nothing of it reached the shipment, or no day did", () => {
    expect(dayToTakeBack([])).toBeNull();
    // Still waiting, failed, or cancelled, and never tried: the void cancels it, nothing to take back.
    for (const status of ["pending", "failed", "cancelled"]) expect(dayToTakeBack([row("received", { warehouseReceivedDate: "2026-11-27" }, status)]), status).toBeNull();
    for (const status of ["pending", "failed", "cancelled"]) expect(dayToTakeBack([{ ...row("received", { warehouseReceivedDate: "2026-11-27" }, status), attempts: 0, lockedUntil: null }]), status).toBeNull();
    // A plate alone; a day Shipments kept (a release made there stays theirs); a day an earlier void took back.
    expect(dayToTakeBack([row("plate", { plateNumber: "1AB 2345" })])).toBeNull();
    expect(dayToTakeBack([row("released", { warehouseReleasedDate: "2026-11-27", dayKept: "true" })])).toBeNull();
    expect(dayToTakeBack([row("released", { warehouseReleasedDate: "2026-11-27", takenBack: "true" })])).toBeNull();
    expect(dayWritten(row("released", { plateNumber: "1AB 2345" }))).toBeNull();
  });
});

// Review of fix step 4, Minor 3: a row tried and then cancelled or failed may have written its day (the answer was
// lost) - sentReleasedDays counts it as the gate's, and the void left it on the shipment for good.
describe("a row that was tried and never settled as sent", () => {
  const tried = (status: string, lockedUntil: Date | null = null) => ({ ...row("released", { warehouseReleasedDate: "2026-11-27" }, status), attempts: 1, lockedUntil });
  const now = at("2026-11-27T08:10:00Z");

  it("is taken back as a day that is only maybe there: Shipments decides, and finding none is not worth a line", () => {
    for (const status of ["pending", "failed", "cancelled"]) {
      expect(dayToTakeBack([tried(status)], now), status).toEqual({ which: "released", day: "2026-11-27", rowIds: ["r1"], since: "2026-11-27T08:00:00.000Z", maybe: true });
    }
    const maybe = takeBackRow({ companyId: "c1", id: "m1", shipmentId: "s1" }, dayToTakeBack([tried("failed")], now)!, { userId: "u", role: "manager" });
    expect(maybe.payload).toEqual({ takeBack: "2026-11-27", since: "2026-11-27T08:00:00.000Z", maybe: "true" });
    expect(quietTakeBack(maybe, { takenBack: false, holds: "" })).toBe(true);
    expect(quietTakeBack(maybe, { takenBack: false, holds: "2026-11-28" })).toBe(true);
    // A day that did go, one a person typed, and a record standing again are still said.
    expect(quietTakeBack(maybe, { takenBack: true })).toBe(false);
    expect(quietTakeBack(maybe, { takenBack: false, holds: "2026-11-27", typed: true })).toBe(false);
    expect(quietTakeBack(maybe, { takenBack: false, stands: "WCZ1 of this shipment stands released again" })).toBe(false);
    expect(quietTakeBack({ kind: "released", payload: { takeBack: "2026-11-27" } }, { takenBack: false, holds: "" })).toBe(false);
  });

  it("is left to its own landing while it is being sent at this moment", () => {
    expect(dayToTakeBack([tried("pending", at("2026-11-27T08:11:00Z"))], now)).toBeNull();
    // The claim ran out: the delivery died, and the day may be there.
    expect(dayToTakeBack([tried("pending", at("2026-11-27T08:09:00Z"))], now)).toMatchObject({ maybe: true });
  });

  it("does not make a sent day a maybe, and counts from the first row that may have written", () => {
    const first = { ...tried("failed"), id: "r0", createdAt: at("2026-11-27T07:00:00Z") };
    expect(dayToTakeBack([row("released", { warehouseReleasedDate: "2026-11-27" }), first], now)).toEqual({ which: "released", day: "2026-11-27", rowIds: ["r0", "r1"], since: "2026-11-27T07:00:00.000Z" });
  });
});

// Review of fix step 4, Minors 5 and 8.
describe("what a void may and may not do to the shipment", () => {
  it("says a day on its way is taken back when it lands", () => {
    expect(takenBackWhenItLands("released", "the container gate-out", "2026-11-28T08:00:00.000Z", "Jana").event).toMatchObject({
      kind: "shipmentDayTakeBack",
      detail: "it was being sent from the container gate-out at the moment of the void — if it reaches the shipment, the gate takes it back",
    });
  });

  it("names what caught the day on its way when nothing was voided", () => {
    const lands = takenBackWhenItLands("received", "the position's receipt, sent to the job the position was linked to before", "2026-12-21T08:00:00.000Z", "Jana", "relink");
    expect(lands.event.detail).toBe(
      "it was being sent from the position's receipt, sent to the job the position was linked to before when the position's link was changed — if it reaches the shipment, the gate takes it back",
    );
    for (const by of ["relink", "cleared", "deleted", "removed"] as const) {
      const { event, notice } = takenBackWhenItLands("received", "the typed Received in warehouse date", "2026-12-21T08:00:00.000Z", "Jana", by);
      expect(`${event.detail} ${notice}`).not.toContain("void");
    }
  });

  it("never empties a day a person typed, and says whose it is", () => {
    expect(takeBackSettledEvent({ which: "released", day: "2026-11-27" }, { takenBack: false, holds: "2026-11-27", typed: true }, "2026-11-28T08:00:05.000Z")).toMatchObject({
      kind: "shipmentDayKept",
      detail: "the shipment's 27.11.2026 was set in Shipments, not by this stamp — a void leaves it",
    });
  });

  it("with a record standing released, the shipment gets that record's own day instead of the voided one", () => {
    const prague = (d: Date) => d.toISOString().slice(0, 10);
    expect(standingReleasedDay({ impRelease: at("2026-11-28T09:00:00Z"), leftAt: null }, prague)).toBe("2026-11-28");
    expect(standingReleasedDay({ impRelease: null, leftAt: at("2026-11-29T09:00:00Z") }, prague)).toBe("2026-11-29");
    expect(standingReleasedDay({ impRelease: null, leftAt: null }, prague)).toBe("");
    expect(takeBackSettledEvent({ which: "released", day: "2026-11-27" }, { takenBack: false, stands: "WCZ1 of this shipment stands released again", setTo: "2026-11-28" }, "2026-11-28T09:00:05.000Z").detail).toBe(
      "WCZ1 of this shipment stands released again — the shipment now holds its day, 28.11.2026, not the voided stamp's 27.11.2026",
    );
  });
});

describe("the take-back row", () => {
  const take = { which: "released" as const, day: "2026-11-27" };
  const made = takeBackRow({ companyId: "c1", id: "m1", shipmentId: "s1" }, take, { userId: "manager-1", role: "manager" });

  it("goes as the manager who voided, of the day's own kind, under a stamp no void cancels", () => {
    expect(made).toEqual({ companyId: "c1", movementId: "m1", shipmentId: "s1", kind: "released", stamp: TAKE_BACK_STAMP, payload: { takeBack: "2026-11-27" }, actingUserId: "manager-1", actingRole: "manager" });
    expect(["gateIn", "gateOut", "impRelease", "expDraft", "expReceipt", "tally", "receipt"]).not.toContain(TAKE_BACK_STAMP);
  });

  it("is told apart from a row that sets a day, and never counts as a day written", () => {
    expect(isTakeBackRow(made)).toBe(true);
    expect(takeBackOf(made)).toEqual(take);
    expect(takeBackWhat(made)).toBe("warehouse released date taken back");
    expect(dayWritten(made)).toBeNull();
    expect(isTakeBackRow(row("released", { warehouseReleasedDate: "2026-11-27" }))).toBe(false);
    expect(isTakeBackRow({ kind: "plate", payload: { takeBack: "2026-11-27" } })).toBe(false);
    expect(isTakeBackRow({ kind: "received", payload: { takeBack: "soon" } })).toBe(false);
  });
});

describe("a record whose stamp stands again keeps the day on the shipment", () => {
  const none = { visit: "výdej", gateIn: null, receivedAt: null, impRelease: null, leftAt: null };

  it("released: the WH release, or gone in a container", () => {
    expect(stampStands("released", none)).toBe(false);
    expect(stampStands("released", { ...none, impRelease: at("2026-11-27T08:00:00Z") })).toBe(true);
    expect(stampStands("released", { ...none, leftAt: at("2026-11-27T08:00:00Z") })).toBe(true);
    // The pick-up truck's gate-in releases nothing.
    expect(stampStands("released", { ...none, gateIn: at("2026-11-27T08:00:00Z") })).toBe(false);
  });

  it("received: a receipt or a tally, or the gate-in of inbound cargo - not the pick-up truck's", () => {
    expect(stampStands("received", none)).toBe(false);
    expect(stampStands("received", { ...none, receivedAt: at("2026-11-27T08:00:00Z") })).toBe(true);
    expect(stampStands("received", { ...none, visit: "příjem", gateIn: at("2026-11-27T08:00:00Z") })).toBe(true);
    expect(stampStands("received", { ...none, gateIn: at("2026-11-27T08:00:00Z") })).toBe(false);
  });

  // Review of system-29: a record standing received by its own receipt, tally or gate-in left the voided day on the shipment.
  it("received: the standing record's own day is its receipt's or tally's, its inbound gate-in's, or its typed day", () => {
    const prague = (d: Date) => d.toISOString().slice(0, 10);
    expect(standingReceivedDay({ ...none, receivedAt: at("2026-11-25T08:00:00Z"), loadInDate: "2026-11-25" }, prague)).toBe("2026-11-25");
    expect(standingReceivedDay({ ...none, visit: "příjem", gateIn: at("2026-11-26T08:00:00Z") }, prague)).toBe("2026-11-26");
    expect(standingReceivedDay({ ...none, loadInDate: "2026-11-24" }, prague)).toBe("2026-11-24");
    // The pick-up truck's gate-in receives nothing; nothing stands.
    expect(standingReceivedDay({ ...none, gateIn: at("2026-11-26T08:00:00Z") }, prague)).toBe("");
    expect(standingReceivedDay(none, prague)).toBe("");
  });

  it("received: the shipment gets the standing record's own day once it holds the voided one no more, and the line says what it holds", () => {
    const stands = "WCZ1 of this shipment stands received now";
    // Emptied now, or by a try before this one that got no further: the standing day is set.
    expect(standingTakeBackResult(stands, "2026-11-25", { takenBack: true, holds: "" })).toEqual({ takenBack: false, stands, setTo: "2026-11-25" });
    expect(standingTakeBackResult(stands, "2026-11-25", { takenBack: false, holds: "" })).toEqual({ takenBack: false, stands, setTo: "2026-11-25" });
    // It holds the standing record's day already: that day stays.
    expect(standingTakeBackResult(stands, "2026-11-25", { takenBack: false, holds: "2026-11-25" })).toEqual({ takenBack: false, stands });
    // It holds another day, or the voided day a person typed: said as it is, not as the standing record's day.
    expect(standingTakeBackResult(stands, "2026-11-25", { takenBack: false, holds: "2026-11-28" })).toEqual({ takenBack: false, holds: "2026-11-28" });
    expect(standingTakeBackResult(stands, "2026-11-25", { takenBack: false, holds: "2026-11-27", typed: true })).toEqual({ takenBack: false, holds: "2026-11-27", typed: true });
    expect(takeBackSettledEvent({ which: "received", day: "2026-11-27" }, standingTakeBackResult(stands, "2026-11-25", { takenBack: true, holds: "" }), "2026-11-28T09:00:05.000Z").detail).toBe(
      "WCZ1 of this shipment stands received now — the shipment now holds its day, 25.11.2026, not the voided stamp's 27.11.2026",
    );
  });
});

describe("what the record and the manager are told", () => {
  const take = { which: "received" as const, day: "2026-11-27" };

  it("at the void: the gate takes the day back - nobody is sent to Shipments", () => {
    const { event, notice } = takeBackQueued(take, "this tally", "2026-11-28T08:00:00.000Z", "Jana Nová");
    expect(event).toEqual({
      kind: "shipmentDayTakeBack",
      label: "Shipment's warehouse received date is taken back",
      at: "2026-11-28T08:00:00.000Z",
      by: "Jana Nová",
      detail: "27.11.2026 was set from this tally — the gate empties it on the shipment, unless the shipment holds another day by now",
    });
    expect(notice).toBe("The shipment's warehouse received date (27.11.2026) was set from this tally: the gate takes it back on the shipment — nothing to correct in Shipments.");
    expect(notice).not.toMatch(/correct it in Shipments/);
  });

  it("when it is settled: emptied, or why the day stays", () => {
    const when = "2026-11-28T08:00:05.000Z";
    expect(takeBackSettledEvent(take, { takenBack: true }, when)).toMatchObject({ kind: "shipmentUpdated", label: "Shipment updated: warehouse received date taken back", detail: "was 27.11.2026 · emptied" });
    expect(takeBackSettledEvent(take, { takenBack: false, holds: "2026-11-28" }, when)).toMatchObject({
      kind: "shipmentDayKept",
      label: "Shipment's warehouse received date not taken back",
      detail: "the shipment holds 28.11.2026 now, not the voided stamp's 27.11.2026",
    });
    expect(takeBackSettledEvent(take, { takenBack: false, holds: "" }, when).detail).toBe("the shipment's warehouse received date is empty already");
    expect(takeBackSettledEvent(take, { takenBack: false, stands: "WCZ2026112701 of this shipment stands received again" }, when).detail).toBe(
      "WCZ2026112701 of this shipment stands received again — its day stays on the shipment",
    );
  });
});

// WHC-2477: a voided receipt or tally gives the position back its typed received day, which the shipment had first.
describe("a typed received day that stands", () => {
  it("is the shipment's day only for import cargo with a real date", () => {
    expect(typedReceivedDay({ visit: "výdej", loadInDate: "2026-12-15" })).toBe("2026-12-15");
    expect(typedReceivedDay({ visit: "výdej", loadInDate: "" })).toBe("");
    expect(typedReceivedDay({ visit: "příjem", loadInDate: "2026-12-15" })).toBe("");
  });

  it("keeps the record standing received, so a day landing late is not taken back", () => {
    expect(stampStands("received", { visit: "výdej", receivedAt: null, gateIn: null, loadInDate: "2026-12-15" })).toBe(true);
    expect(stampStands("received", { visit: "výdej", receivedAt: null, gateIn: null, loadInDate: "" })).toBe(false);
    expect(stampStands("released", { visit: "výdej", impRelease: null, leftAt: null, loadInDate: "2026-12-15" })).toBe(false);
  });

  it("says the day stays, and whether it was sent again", () => {
    const kept = typedDayStays("2026-12-15", "this receipt", "2026-12-17T09:00:00Z", "Eva", false);
    expect(kept.event).toMatchObject({ kind: "shipmentDayKept", label: "Shipment's warehouse received date stays" });
    expect(kept.event.detail).toBe("15.12.2026 is the typed Received in warehouse date, which the position has again — not taken back with this receipt");
    expect(kept.notice).toBe("The shipment keeps its warehouse received date 15.12.2026: it is the typed Received in warehouse date, which the position has again.");
    expect(typedDayStays("2026-12-15", "this tally", "2026-12-17T09:00:00Z", "Eva", true).event.detail).toMatch(/; sent to the shipment again$/);
  });
});

// Review of system-29: the typed day went to the shipment only when it changed on a record linked before the save. A
// record created already linked, or linked later (also in the same save), never sent it - and under D6 nobody can
// type Warehouse Received in Shipments.
describe("the typed received day on a save of the gate record", () => {
  const own = { shipmentId: null, visit: "výdej", loadInDate: "2026-12-15", receivedAt: null };
  const linked = { ...own, shipmentId: "s1" };

  it("goes to the shipment of a record created already linked, or linked later - also in the same save", () => {
    // Created for a job: nothing was linked before.
    expect(typedDayOnSave({ ...own, loadInDate: "" }, { shipmentId: "s1", loadInDate: "2026-12-15" }, false)).toEqual({ day: "2026-12-15", sendTo: "s1", takeBackFrom: null, cancel: false });
    expect(typedDayOnSave(own, { shipmentId: "s1", loadInDate: "2026-12-15" }, false)).toEqual({ day: "2026-12-15", sendTo: "s1", takeBackFrom: null, cancel: false });
    expect(typedDayOnSave({ ...own, loadInDate: "" }, { shipmentId: "s1", loadInDate: "2026-12-15" }, true)).toEqual({ day: "2026-12-15", sendTo: "s1", takeBackFrom: null, cancel: false });
  });

  it("is taken back from the shipment the record leaves, and goes to the one it is linked to now", () => {
    expect(typedDayOnSave(linked, { shipmentId: "s2", loadInDate: "2026-12-15" }, false)).toEqual({ day: "2026-12-15", sendTo: "s2", takeBackFrom: "s1", cancel: true });
    expect(typedDayOnSave(linked, { shipmentId: null, loadInDate: "2026-12-15" }, false)).toEqual({ day: "2026-12-15", sendTo: null, takeBackFrom: "s1", cancel: true });
    expect(typedDayOnSave(linked, { shipmentId: "s2", loadInDate: "2026-12-14" }, true)).toEqual({ day: "2026-12-14", sendTo: "s2", takeBackFrom: "s1", cancel: true });
  });

  it("on a record that stays linked: a changed day replaces the old one, a cleared one is taken back", () => {
    expect(typedDayOnSave(linked, { shipmentId: "s1", loadInDate: "2026-12-14" }, true)).toEqual({ day: "2026-12-14", sendTo: "s1", takeBackFrom: null, cancel: true });
    expect(typedDayOnSave({ ...linked, loadInDate: "" }, { shipmentId: "s1", loadInDate: "2026-12-14" }, true)).toEqual({ day: "2026-12-14", sendTo: "s1", takeBackFrom: null, cancel: true });
    expect(typedDayOnSave(linked, { shipmentId: "s1", loadInDate: "" }, true)).toEqual({ day: "", sendTo: null, takeBackFrom: "s1", cancel: true });
  });

  it("does nothing when neither the day nor the link changes, with no typed day, or once a receipt or a tally received the record", () => {
    const none = { day: "", sendTo: null, takeBackFrom: null, cancel: false };
    expect(typedDayOnSave(linked, { shipmentId: "s1", loadInDate: "2026-12-15" }, false)).toEqual(none);
    expect(typedDayOnSave({ ...linked, loadInDate: "" }, { shipmentId: "s2", loadInDate: "" }, false)).toEqual(none);
    expect(typedDayOnSave({ ...own, visit: "příjem" }, { shipmentId: "s1", loadInDate: "2026-12-15" }, false)).toEqual(none);
    expect(typedDayOnSave({ ...linked, receivedAt: new Date("2026-12-15T08:00:00Z") }, { shipmentId: "s2", loadInDate: "2026-12-15" }, false)).toEqual(none);
  });
});

// Review of system-29: on a re-link only a typed day moved with the record; the day a receipt, a tally or a release gave
// the old shipment stayed there, and the new one never got it - under D6 nobody can put either right in Shipments.
describe("the days a record's own stamps gave the shipment, on a save that moves its link", () => {
  const dayOf = (d: Date) => d.toISOString().slice(0, 10);
  const at = (day: string) => new Date(`${day}T08:00:00Z`);
  const receipt = { kind: "positionReceived", label: "Received", at: "2026-12-10T08:00:00Z", by: "Eva" };
  const tally = { kind: "tallyReceived", label: "Tally", at: "2026-12-10T08:00:00Z", by: "Eva" };
  const voided = { kind: "positionReceiptVoided", label: "Receipt voided", at: "2026-12-10T09:00:00Z", by: "Eva" };
  const received = { shipmentId: "s1", visit: "výdej", receivedAt: at("2026-12-10"), events: [receipt] };

  it("take the received day of its receipt or tally from the shipment it leaves, and give it to the one it joins", () => {
    expect(stampDaysOnRelink(received, "s2", dayOf)).toEqual({ takeBackFrom: "s1", sendTo: "s2", received: { day: "2026-12-10", source: "receipt" }, released: null });
    expect(stampDaysOnRelink({ ...received, events: [tally] }, "s2", dayOf)?.received).toEqual({ day: "2026-12-10", source: "tally" });
    // A receipt voided, then received by a tally: the tally's.
    expect(stampDaysOnRelink({ ...received, events: [receipt, voided, tally] }, "s2", dayOf)?.received?.source).toBe("tally");
    // Unlinked: taken back only; a record of its own linked later: given only.
    expect(stampDaysOnRelink(received, null, dayOf)).toMatchObject({ takeBackFrom: "s1", sendTo: null });
    expect(stampDaysOnRelink({ ...received, shipmentId: null }, "s2", dayOf)).toMatchObject({ takeBackFrom: null, sendTo: "s2", received: { day: "2026-12-10" } });
  });

  it("the received day of inbound cargo's gate-in, and the released day of its WH release or of the container it left in", () => {
    expect(stampDaysOnRelink({ shipmentId: "s1", visit: "příjem", gateIn: at("2026-12-09") }, "s2", dayOf)?.received).toEqual({ day: "2026-12-09", source: "gateIn" });
    // An outbound gate-in is the pick-up truck: no received day.
    expect(stampDaysOnRelink({ shipmentId: "s1", visit: "výdej", gateIn: at("2026-12-09") }, "s2", dayOf)).toBeNull();
    expect(stampDaysOnRelink({ ...received, impRelease: at("2026-12-12") }, "s2", dayOf)).toMatchObject({ received: { day: "2026-12-10" }, released: { day: "2026-12-12", source: "impRelease" } });
    expect(stampDaysOnRelink({ shipmentId: "s1", visit: "výdej", leftAt: at("2026-12-13") }, "s2", dayOf)?.released).toEqual({ day: "2026-12-13", source: "containerGateOut" });
  });

  it("nothing when the link does not move, or no stamp of its own gave a day (a typed day is typedDayOnSave's)", () => {
    expect(stampDaysOnRelink(received, "s1", dayOf)).toBeNull();
    expect(stampDaysOnRelink({ shipmentId: null, visit: "výdej", receivedAt: null }, null, dayOf)).toBeNull();
    expect(stampDaysOnRelink({ shipmentId: "s1", visit: "výdej", receivedAt: null }, "s2", dayOf)).toBeNull();
  });

  it("go to the new shipment under the stamp that gave them, so a later void of the stamp takes them back there", () => {
    const actor = { userId: "u1", role: "manager" };
    expect(stampDayRow({ companyId: "c1", id: "m1", positionRef: "WCZ-7" }, "s2", "received", { day: "2026-12-10", stamp: "receipt" }, "", actor)).toEqual({
      companyId: "c1", movementId: "m1", shipmentId: "s2", kind: "received", stamp: "receipt", payload: { warehouseReceivedDate: "2026-12-10", warehouseReference: "WCZ-7" }, actingUserId: "u1", actingRole: "manager",
    });
    expect(stampDayRow({ companyId: "c1", id: "m1" }, "s2", "received", { day: "2026-12-10", stamp: stampOf({ day: "2026-12-10", source: "tally" }) }, "", actor)).toMatchObject({ stamp: "tally", payload: { warehouseReceivedDate: "2026-12-10" } });
    expect(stampDayRow({ companyId: "c1", id: "m1", positionRef: "WCZ-7" }, "s2", "released", { day: "2026-12-12", stamp: "impRelease" }, "1AB 2345", actor)).toMatchObject({
      kind: "released", stamp: "impRelease", payload: { warehouseReleasedDate: "2026-12-12", plateNumber: "1AB 2345" },
    });
    expect(stampDayRow({ companyId: "c1", id: "m1" }, "s2", "released", { day: "2026-12-13", stamp: stampOf({ day: "2026-12-13", source: "containerGateOut" }) }, "", actor)).toMatchObject({ stamp: "containerGateOut", payload: { warehouseReleasedDate: "2026-12-13" } });
    // The stamps of the rows taken back from the shipment it leaves: every one that gives a day of its kind.
    expect(DAY_STAMPS).toEqual({ received: ["receipt", "tally", "gateIn", "typedDay"], released: ["impRelease", "gateOut", "containerGateOut"] });
    expect(relinkedFrom({ day: "2026-12-10", source: "tally" })).toBe("the position's tally, sent to the job the position was linked to before");
  });
});

// Re-review 2 of system-29: the new job got the WH release's day although the old one held the day of a gate-out voided
// and stamped again; and a day caught on its way by a re-link was told as a voided stamp's.
describe("the day a re-linked record gives the job it joins", () => {
  const sent = (stamp: string, day: string, createdAt: string, id: string) => ({ ...row("released", { warehouseReleasedDate: day }, "sent", createdAt, id), stamp });

  it("is the record's current day - its newest day row to the job it leaves, under that row's stamp - else its own", () => {
    const standing = { day: "2026-12-01", source: "impRelease" as const };
    // Released with its gate-out on 1.12; the gate-out voided (nothing taken back) and stamped again on 3.12.
    const owed = [sent("impRelease", "2026-12-01", "2026-12-01T08:00:00Z", "r1"), sent("gateOut", "2026-12-03", "2026-12-03T08:00:00Z", "r2")];
    expect(relinkedDay(owed, standing)).toEqual({ day: "2026-12-03", stamp: "gateOut" });
    expect(dayToTakeBack(owed)).toMatchObject({ day: "2026-12-03", stamp: "gateOut" });
    // Nothing reached the job, or what did was cancelled or taken back: the record's own day.
    expect(relinkedDay([], standing)).toEqual({ day: "2026-12-01", stamp: "impRelease" });
    expect(relinkedDay([{ ...sent("gateOut", "2026-11-30", "2026-11-30T08:00:00Z", "r0"), status: "cancelled" as never }], standing)).toEqual({ day: "2026-12-01", stamp: "impRelease" });
    expect(relinkedDay([{ ...sent("gateOut", "2026-11-30", "2026-11-30T08:00:00Z", "r0"), payload: { warehouseReleasedDate: "2026-11-30", takenBack: "true" } }], standing)).toEqual(
      { day: "2026-12-01", stamp: "impRelease" },
    );
  });

  // Round 3 (scratch-rr2/relinkedDayStale.ts): the typed day 01.12 was sent to job A; the receipt on 03.12 was tried once
  // while Shipments was down. Re-linked in that window, job B got 01.12 - the day last sent, not the record's.
  it("is the newest day row whatever its status, not the day last sent", () => {
    const owed = [
      { ...row("received", { warehouseReceivedDate: "2026-12-01" }, "sent", "2026-12-01T08:00:00Z", "typed"), stamp: "typedDay", attempts: 1 },
      { ...row("received", { warehouseReceivedDate: "2026-12-03" }, "pending", "2026-12-03T09:00:00Z", "receipt"), stamp: "receipt", attempts: 1 },
    ];
    expect(relinkedDay(owed, { day: "2026-12-03", source: "receipt" })).toEqual({ day: "2026-12-03", stamp: "receipt" });
    expect(relinkedDay([{ ...owed[1]!, status: "failed" as never }, owed[0]!], { day: "2026-12-03", source: "receipt" })).toEqual({ day: "2026-12-03", stamp: "receipt" });
  });

  // Round 3: the new job got the plate of the release, not one corrected since.
  it("goes with the plate the job it leaves was sent last - one corrected after the release - else the record's own", () => {
    const released = { ...sent("impRelease", "2026-12-01", "2026-12-01T08:00:00Z", "r1"), payload: { warehouseReleasedDate: "2026-12-01", plateNumber: "1AB 2345" } };
    const corrected = { ...row("plate", { plateNumber: "9ZZ 9999" }, "pending", "2026-12-02T08:00:00Z", "r2"), stamp: "impRelease" };
    expect(relinkedPlate([released, corrected], "9ZZ 9999")).toBe("9ZZ 9999");
    expect(relinkedPlate([corrected, released], "")).toBe("9ZZ 9999");
    expect(relinkedPlate([released], "")).toBe("1AB 2345");
    expect(relinkedPlate([], " 5CD 6789 ")).toBe("5CD 6789");
    expect(relinkedPlate([{ ...corrected, status: "cancelled" as never }, released], "")).toBe("1AB 2345");
  });

  it("names a day caught on its way by the re-link as such, not as a voided stamp's", () => {
    expect(takeBackQueued({ which: "received", day: "2026-12-10" }, RELINKED_IN_FLIGHT, "2026-12-11T08:00:00Z", "Shipments").event.detail).toBe(
      "10.12.2026 was set from an update on its way when the position was linked to another job — the gate empties it on the shipment, unless the shipment holds another day by now",
    );
  });
});

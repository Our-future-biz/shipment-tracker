import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { approvalNoteRepository } from "../../repositories/approvalNote.repository";
import { answerEvents, appendEvent, priceEvents } from "../../repositories/event.repository";
import { haulierRepository } from "../../repositories/haulier.repository";
import { truckingBellRepository } from "../../repositories/truckingBell.repository";

// What only the database proves of Trucking → Managers → Approvals (Council Outlay 16, step 4). Runs only under
// `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersApprovals.db.test.ts).

const LONG_AGO = new Date("2026-01-01T00:00:00Z");
const answered = (company: string, to: string[], title = "Margin approved") =>
  appendEvent(db, company, { kind: "margin_approved", consignmentId: randomUUID(), byUserId: randomUUID(), byName: "Eva", payload: { changes: {}, answer: { title, href: "/x", to } } });

describe("the answers", () => {
  it("are read for the users they are for, of their own company only; the page reads them all", async () => {
    const [company, other, user, colleague] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await answered(company, [user, colleague], "both");
    await answered(company, [colleague], "colleague's");
    await answered(company, [], "nobody's");
    await answered(other, [user], "another company's");
    await appendEvent(db, company, { kind: "consignment_updated", consignmentId: randomUUID(), payload: { changes: {} } });
    const titles = async (userId?: string) => (await answerEvents(company, LONG_AGO, userId)).map((e) => e.payload.answer!.title).sort();
    expect(await titles(user)).toEqual(["both"]);
    expect(await titles()).toEqual(["both", "colleague's", "nobody's"]);
    expect(await answerEvents(company, new Date(Date.now() + 60_000))).toEqual([]);
  });

  it("can be marked as read in the bell", async () => {
    const [company, user, event] = [randomUUID(), randomUUID(), randomUUID()];
    await truckingBellRepository.markSeen(company, user, [{ tripId: event, kind: "ANSWERED" }]);
    expect([...(await truckingBellRepository.seen(company, user, [event])).keys()]).toEqual([`${event}:ANSWERED`]);
  });
});

describe("the note for the manager", () => {
  it("is one per consignment or trip, the last one written, of its own company", async () => {
    const [company, subject] = [randomUUID(), randomUUID()];
    const note = (text: string) => ({ text, byUserId: randomUUID(), byName: "Jana" });
    await approvalNoteRepository.save(company, "margin", subject, note("first"));
    await approvalNoteRepository.save(company, "margin", subject, note("second"));
    await approvalNoteRepository.save(company, "cover", subject, note("the trip's"));
    const other = randomUUID();
    await approvalNoteRepository.save(company, "margin", other, note("another's"));
    expect((await approvalNoteRepository.listFor(company, "margin", [subject])).map((n) => n.text)).toEqual(["second"]);
    expect((await approvalNoteRepository.listFor(company, "margin", [subject, other])).map((n) => n.text).sort()).toEqual(["another's", "second"]);
    expect(await approvalNoteRepository.listFor(company, "margin", [])).toEqual([]);
    expect((await approvalNoteRepository.find(company, "cover", subject))?.text).toBe("the trip's");
    expect(await approvalNoteRepository.find(randomUUID(), "margin", subject)).toBeNull();
  });
});

describe("what a row's refusal is read from", () => {
  it("the price changes of several consignments, newest first, and the preparations of several hauliers", async () => {
    const [company, a, b, h1, h2] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const consignmentId of [a, b]) await appendEvent(db, company, { kind: "consignment_updated", consignmentId, payload: { changes: { sell: { before: 1, after: 2 } } } });
    await appendEvent(db, company, { kind: "trip_repriced", consignmentId: a, payload: { changes: {} } });
    await appendEvent(db, company, { kind: "stamp_set", consignmentId: a, payload: { changes: {} } });
    expect((await priceEvents(company, [a])).map((e) => e.kind)).toEqual(["trip_repriced", "consignment_updated"]);
    expect(await priceEvents(company, [a, b])).toHaveLength(3);
    for (const customerId of [h1, h2]) await appendEvent(db, company, { kind: "profile_updated", customerId, payload: { changes: {} } });
    expect((await haulierRepository.preparationEventsOf(company, [h1, h2])).map((e) => e.customerId).sort()).toEqual([h1, h2].sort());
    expect(await haulierRepository.preparationEvents(company, h1)).toHaveLength(1);
  });
});

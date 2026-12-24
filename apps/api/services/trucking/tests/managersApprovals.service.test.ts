import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-approvals (Council Outlay 16, step 4): who may read it, whose each row is, and that a queue
// that cannot be read is named and null.
const me = vi.hoisted(() => ({ userID: "m1", companyID: "c1", role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => me }));
vi.mock("~encore/clients", () => ({ auth: { absencesList: vi.fn() }, customers: { supplierApprovalList: vi.fn() }, holidays: { _internalHolidaysLastChange: vi.fn(async () => ({ at: "h1" })) } }));
vi.mock("../../../lib/companyUsers", () => ({ companyUsersWithRoles: vi.fn() }));
vi.mock("../lib/czHolidays", () => ({ czHolidays: vi.fn(async () => []) }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana") }));
vi.mock("../repositories/approvalNote.repository", () => ({ approvalNoteRepository: { listFor: vi.fn(async () => []), find: vi.fn(async () => null), save: vi.fn() } }));
vi.mock("../repositories/consignment.repository", () => ({ consignmentRepository: { findMany: vi.fn() } }));
vi.mock("../repositories/trip.repository", () => ({ tripRepository: { findMany: vi.fn() } }));
vi.mock("../repositories/leg.repository", () => ({ legRepository: { forConsignments: vi.fn() } }));
vi.mock("../repositories/event.repository", () => ({ answerEvents: vi.fn(async () => []), priceEvents: vi.fn(async () => []), lastEventId: vi.fn(async () => "e1") }));
vi.mock("../services/consignment.service", () => ({ consignmentService: { judgedInWork: vi.fn(), load: vi.fn(), askMarginAgain: vi.fn() } }));
vi.mock("../services/exception.service", () => ({ exceptionService: { list: vi.fn(async () => []) } }));
vi.mock("../services/haulier.service", () => ({ haulierService: { waitingForApproval: vi.fn(async () => []) } }));
vi.mock("../repositories/haulier.repository", () => ({ haulierRepository: { lastChange: vi.fn(async () => "p1") } }));
vi.mock("../services/haulierInvoice.service", () => ({ haulierInvoiceService: { waitingForApproval: vi.fn(async () => ({ waiting: [], claimsRead: true, cut: false })) } }));
vi.mock("../services/settings.service", () => ({ settingsService: { get: vi.fn(async () => ({ marginFloor: { percent: 8, minAmountCzk: 300 } })) } }));
vi.mock("../services/tariff.service", () => ({ tariffService: { buyRisesWaiting: vi.fn(async () => []) } }));
vi.mock("../services/trip.service", () => ({ tripService: { coverWaiting: vi.fn(async () => []), load: vi.fn(), carriedBy: vi.fn(async () => []) } }));

import { auth, customers } from "~encore/clients";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import { czHolidays } from "../lib/czHolidays";
import { truckingApprovalNoteGet, truckingApprovalNoteSave, truckingManagersApprovals } from "../controllers/truckingManagersApprovals.controller";
import { approvalNoteRepository } from "../repositories/approvalNote.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { answerEvents, priceEvents } from "../repositories/event.repository";
import { legRepository } from "../repositories/leg.repository";
import { tripRepository } from "../repositories/trip.repository";
import { consignmentService } from "../services/consignment.service";
import { exceptionService } from "../services/exception.service";
import { haulierService } from "../services/haulier.service";
import { haulierInvoiceService } from "../services/haulierInvoice.service";
import { tripService } from "../services/trip.service";
import { forgetHaulierQueue, truckingManagersApprovalsService } from "../services/managersApprovals.service";
import { haulierRepository } from "../repositories/haulier.repository";
import { forgetInWork } from "../services/sharedInWork";

const NOW = new Date("2026-12-16T09:00:00Z"); // a Wednesday
const actor = (over: Partial<typeof me> = {}) => ({ ...me, ...over }) as never;
const read = (over: Partial<typeof me> = {}) => truckingManagersApprovalsService.approvals(actor(over), NOW);
const judged = (id: string, kinds: string[], over: object = {}) => ({
  item: { id, ref: id, scope: "FTL", status: "PLANNED", pickupDate: "2026-12-17", tripId: `trip-${id}`, marginCzk: -500, marginPercent: -5, ...over },
  signals: kinds.map((kind) => ({ kind, text: kind, urgent: kind === "exception_open" || kind === "margin_below_floor", since: null })),
});
const stored = (id: string, over: object = {}) => ({ id, ref: id, customerName: "Alfa", tripId: `trip-${id}`, createdByUserId: "u1", createdAt: new Date("2026-12-10T08:00:00Z"), marginApproval: null, notices: [], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  forgetInWork();
  forgetHaulierQueue();
  vi.mocked(haulierRepository.lastChange).mockResolvedValue("p1" as never);
  me.role = "manager";
  vi.mocked(companyUsersWithRoles).mockResolvedValue([
    { id: "m1", email: "m1@x", displayName: "Eva", role: "manager" },
    { id: "m2", email: "m2@x", displayName: "Petr", role: "manager" },
    { id: "u1", email: "u1@x", displayName: "Jana", role: "user" },
  ] as never);
  vi.mocked(auth.absencesList).mockResolvedValue({ absences: [] } as never);
  vi.mocked(customers.supplierApprovalList).mockResolvedValue({ approvals: [] } as never);
  // clearAllMocks keeps what a test made them answer.
  vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValue({ waiting: [], claimsRead: true, cut: false });
  vi.mocked(legRepository.forConsignments).mockResolvedValue([]);
  vi.mocked(haulierService.waitingForApproval).mockResolvedValue([]);
  vi.mocked(exceptionService.list).mockResolvedValue([]);
  vi.mocked(consignmentService.judgedInWork).mockResolvedValue({ holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("A", ["margin_below_floor"])], haulierOf: new Map([["A", "h1"]]) } as never);
  vi.mocked(consignmentRepository.findMany).mockImplementation(async (_c, ids) => [stored("A")].filter((c) => ids.includes(c.id)) as never);
  vi.mocked(tripRepository.findMany).mockResolvedValue([{ id: "trip-A", createdByUserId: "u1", cancelledAt: null }] as never);
});

describe("who may read it", () => {
  it.each(["user", "warehouse"])("not a %s account", async (role) => {
    me.role = role;
    await expect((truckingManagersApprovals as unknown as () => Promise<unknown>)()).rejects.toMatchObject({ code: "permission_denied" });
    expect(consignmentService.judgedInWork).not.toHaveBeenCalled();
  });
});

describe("a margin below the floor", () => {
  it("is the reader's to approve, with who booked it, and urgent when the pick-up is due", async () => {
    const a = await read();
    expect(a.queues.margin).toEqual([expect.objectContaining({ ref: "A", state: "yours", by: "Jana", level: "urgent", act: { kind: "margin", id: "A", key: "" } })]);
    expect(a).toMatchObject({ waiting: 1, yours: 1, notKnown: [] });
  });

  it("is another manager's for who booked it, planned its trip or last changed its price", async () => {
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A", { createdByUserId: "m1" })] as never);
    expect((await read()).queues.margin![0]).toMatchObject({ state: "another", act: null, nobodyHere: false });
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A")] as never);
    vi.mocked(priceEvents).mockResolvedValueOnce([{ consignmentId: "A", kind: "consignment_updated", tripId: null, byUserId: "m1", at: new Date("2026-12-11T08:00:00Z"), payload: { changes: { sell: {} } } }] as never);
    expect((await read()).queues.margin![0]).toMatchObject({ state: "another", since: "2026-12-11T08:00:00.000Z" });
  });

  it("is as old as its last price, not as an edit of anything else", async () => {
    const at = (day: string) => new Date(`2026-12-${day}T08:00:00Z`);
    vi.mocked(priceEvents).mockResolvedValueOnce([
      { consignmentId: "A", kind: "consignment_updated", tripId: null, byUserId: "u1", at: at("14"), payload: { changes: { contact: {} } } },
      { consignmentId: "A", kind: "trip_repriced", tripId: "trip-A", byUserId: "u1", at: at("12"), payload: { changes: {} } },
    ] as never);
    expect((await read()).queues.margin![0]!.since).toBe("2026-12-12T08:00:00.000Z");
  });

  it("is nobody's here while the only other manager is away today (D17)", async () => {
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A", { createdByUserId: "m1" })] as never);
    const away = (fromDate: string, toDate: string) => vi.mocked(auth.absencesList).mockResolvedValueOnce({ absences: [{ userId: "m2", fromDate, toDate }] } as never);
    away("2026-12-16", "2026-12-18");
    expect((await read()).queues.margin![0]).toMatchObject({ nobodyHere: true, level: "urgent" });
    away("2026-12-17", "2026-12-18");
    expect((await read()).queues.margin![0]).toMatchObject({ nobodyHere: false });
  });
});

describe("a margin's figures and its first refusal (Owl Council 4, F7)", () => {
  it("come with the row: sell, buy, margin, floor, haulier; and who refused it before", async () => {
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({ holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("A", ["margin_below_floor"], { sellCzk: 10000, buyCzk: 9900, buyReal: false, marginCzk: 100, marginPercent: 1, haulierName: "Bravo" })], haulierOf: new Map() } as never);
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A", { marginRefusal: { byUserId: "m2", byName: "Petr", at: "2026-12-14T08:00:00.000Z", reason: "Too low", marginCzk: 50, askedAgainAt: "2026-12-15T08:00:00.000Z" } })] as never);
    const [r] = (await read()).queues.margin!;
    expect(r).toMatchObject({ since: "2026-12-15T08:00:00.000Z", margin: { sellCzk: 10000, buyCzk: 9900, buyReal: false, marginCzk: 100, marginPercent: 1, floorCzk: 800, haulier: "Bravo" } });
    expect(r!.text).toMatch(/refused before by Petr at .*: “Too low”/);
  });

  it("the admins' figure: what nobody at work may answer (K31)", async () => {
    expect(await read()).toMatchObject({ waiting: 1, nobody: 0 });
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A", { createdByUserId: "m1" })] as never);
    vi.mocked(auth.absencesList).mockResolvedValueOnce({ absences: [{ userId: "m2", fromDate: "2026-12-16", toDate: "2026-12-18" }] } as never);
    expect(await read()).toMatchObject({ waiting: 1, yours: 0, nobody: 1 });
  });
});

describe("the notices", () => {
  it("are cleared here; those asking for the charges of a cancelled trip or a return open the trip too", async () => {
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({ holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("A", ["notice"])], haulierOf: new Map() } as never);
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([
      stored("A", {
        notices: [
          { key: "deleted", code: "JOB_DELETED", text: "Job deleted", at: "2026-12-12T08:00:00.000Z" },
          { key: "cancel-charges:t9", code: "CANCELLED_AFTER_CONFIRM", text: "Cancelled", at: "2026-12-12T08:00:00.000Z" },
          { key: "returned:A", code: "RETURNED_TO_SENDER", text: "Returned", at: "2026-12-13T08:00:00.000Z" },
        ],
      }),
    ] as never);
    const { queues } = await read();
    expect(queues.notice).toEqual([expect.objectContaining({ act: { kind: "notice", id: "A", key: "deleted" } })]);
    expect(queues.charges!.map((r) => [r.href, r.act?.key])).toEqual([["/trucking/trips/t9", "cancel-charges:t9"], ["/trucking/trips/trip-A", "returned:A"]]);
  });
});

describe("the other queues", () => {
  const invoice = (over: object) => ({ invoice: { id: "i", invoiceNumber: "FV1", haulierName: "Bravo", kind: "INVOICE", holdReasons: [], difference: 100, currency: "CZK", totalNet: 5000, totalGross: 6050, dueDate: null, createdBy: "Jana", createdAt: "2026-12-15T08:00:00.000Z", ...over }, first: null, refusalFor: () => null });

  it("an invoice: attention after two working days, urgent when due within three", async () => {
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValue({ claimsRead: true, waiting: [invoice({ id: "new" }), invoice({ id: "waits", createdAt: "2026-12-14T08:00:00.000Z" }), invoice({ id: "due", dueDate: "2026-12-21" }), invoice({ id: "later", dueDate: "2026-12-22" })] } as never);
    const levels = Object.fromEntries((await read()).queues.invoice!.map((r) => [r.id, r.level]));
    expect(levels).toEqual({ "invoice:new": null, "invoice:waits": "attention", "invoice:due": "urgent", "invoice:later": null });
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValue({ claimsRead: true, waiting: [invoice({}), invoice({ id: "c", kind: "CREDIT_NOTE" })] } as never);
    // With VAT, as on the Money tab (Owl Council 4, F9).
    expect((await read()).queues.invoice!.map((r) => r.amount)).toEqual([6050, -6050].map((value) => ({ value, currency: "CZK", withVat: true })));
  });

  it("a haulier on a trip picking up by the next working day is urgent; one with papers missing is not counted", async () => {
    const h = { customerId: "h1", name: "Bravo", isNew: false, changed: ["insurance"], missing: null, preparers: ["u1"], since: null, refusalFor: () => null };
    vi.mocked(haulierService.waitingForApproval).mockResolvedValue([h, { ...h, customerId: "h2", missing: "the licence" }]);
    const a = await read();
    expect(a.queues.haulier!.map((r) => [r.id, r.state, r.level])).toEqual([["haulier:h1", "yours", "urgent"], ["haulier:h2", "waitsFirst", null]]);
    expect(a.waiting).toBe(2);
  });

  it("the hauliers waiting for approval: read once for 5 minutes, again at once after a haulier's profile was saved", async () => {
    await read();
    await truckingManagersApprovalsService.approvals(actor(), new Date(NOW.getTime() + 4 * 60_000));
    expect(haulierService.waitingForApproval).toHaveBeenCalledTimes(1);
    vi.mocked(haulierRepository.lastChange).mockResolvedValue("p2" as never);
    await truckingManagersApprovalsService.approvals(actor(), new Date(NOW.getTime() + 4 * 60_000));
    expect(haulierService.waitingForApproval).toHaveBeenCalledTimes(2);
    await truckingManagersApprovalsService.approvals(actor(), new Date(NOW.getTime() + 10 * 60_000));
    expect(haulierService.waitingForApproval).toHaveBeenCalledTimes(3);
  });

  it("a new haulier company waits for Company approval first, answered here too (D27); another supplier does not show", async () => {
    const c = { threadId: "n1", companyName: "Nova", status: "pending", roles: ["haulier"], requestedBy: "Jana", requestedAt: "2026-12-15T08:00:00.000Z" };
    vi.mocked(customers.supplierApprovalList).mockResolvedValue({ approvals: [c, { ...c, threadId: "n2", roles: ["carrier"] }, { ...c, threadId: "n3", status: "" }] } as never);
    expect((await read()).queues.haulier).toEqual([expect.objectContaining({ ref: "Nova", act: { kind: "company", id: "n1", key: "" } })]);
  });

  it("every open exception, the decided ones apart", async () => {
    const e = { id: "e1", consignmentId: "A", consignmentRef: "A", customerName: "Alfa", kind: "DAMAGE", cause: "HAULIER", decision: "PENDING", amount: null, currency: "CZK", createdBy: "Jana", createdAt: "2026-12-15T08:00:00.000Z" };
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({ holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("A", ["exception_open"])], haulierOf: new Map() } as never);
    vi.mocked(exceptionService.list).mockResolvedValue([e, { ...e, id: "e2", decision: "ABSORB" }] as never);
    const a = await read();
    expect(a.queues.exception!.map((r) => [r.id, r.state])).toEqual([["exception:e1", "yours"], ["exception:e2", "decided"]]);
    expect(a.waiting).toBe(1);
    vi.mocked(exceptionService.list).mockResolvedValue([{ ...e, description: "left door" }, { ...e, id: "e2" }] as never);
    expect((await read()).queues.exception!.map((r) => r.text.split(" · ").at(-1))).toEqual(["1 of 2 alike: left door", "2 of 2 alike"]);
  });
});

describe("an exception's level", () => {
  const e = { id: "e1", consignmentId: "A", consignmentRef: "A", customerName: "Alfa", kind: "DAMAGE", cause: "HAULIER", decision: "PENDING", amount: null, currency: "CZK", createdBy: "Jana", createdAt: "2026-12-14T08:00:00.000Z" };
  const signal = (exceptionId: string, urgent: boolean) => ({ kind: "exception_open", text: "x", urgent, since: null, exceptionId });

  it("is its own signal's, not the most urgent one of its consignment", async () => {
    // e2 was recorded today: no signal yet; e3 waits for attention, not urgently.
    vi.mocked(exceptionService.list).mockResolvedValue([e, { ...e, id: "e2", kind: "WAITING", createdAt: "2026-12-16T08:00:00.000Z" }, { ...e, id: "e3", kind: "SHORTAGE" }] as never);
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({
      holidaysKnown: true, claimsKnown: true, screenings: new Map(), haulierOf: new Map(),
      judged: [{ item: judged("A", []).item, signals: [signal("e1", true), signal("e3", false)] }],
    } as never);
    const levels = Object.fromEntries((await read()).queues.exception!.map((r) => [r.id, r.level]));
    expect(levels).toEqual({ "exception:e1": "urgent", "exception:e2": null, "exception:e3": "attention" });
  });
});

describe("goods above the cover", () => {
  it("are looked for on every truck an LTL consignment still has ahead, and on an FTL one before its pick-up", async () => {
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({
      holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("F", []), judged("gone", [], { status: "PICKED_UP" }), judged("L", [], { scope: "LTL", status: "PICKED_UP", tripId: "run" })],
      haulierOf: new Map(),
    } as never);
    vi.mocked(legRepository.forConsignments).mockResolvedValue([{ tripId: "run", status: "PLANNED" }, { tripId: "linehaul", status: "PLANNED" }, { tripId: "done", status: "DONE" }, { tripId: null, status: "PLANNED" }] as never);
    await read();
    expect(legRepository.forConsignments).toHaveBeenCalledWith("c1", ["L"]);
    expect(tripService.coverWaiting).toHaveBeenCalledWith("c1", ["trip-F", "run", "linehaul"]);
  });
});

describe("the notes shown", () => {
  const trip = { id: "T", ref: "LCZ1", haulierName: "Bravo", createdByUserId: "u1", plannedPickupDate: "2026-12-18", createdAt: new Date("2026-12-11T08:00:00Z"), coverRelease: null };

  it("only the notes of the rows shown, each found by its subject", async () => {
    vi.mocked(tripService.coverWaiting).mockResolvedValueOnce([{ trip, carried: [], cover: { goodsCzk: 9_000_000, limitCzk: 3_000_000 } }] as never);
    vi.mocked(approvalNoteRepository.listFor).mockImplementation(async (_c, queue) =>
      (queue === "margin" ? [{ subjectId: "A", text: "Key customer", byName: "Jana", at: new Date("2026-12-15T08:00:00Z") }] : [{ subjectId: "T", text: "Extra cover bought", byName: "Jana", at: new Date("2026-12-15T09:00:00Z") }]) as never,
    );
    const a = await read();
    expect(approvalNoteRepository.listFor).toHaveBeenCalledWith("c1", "margin", ["A"]);
    expect(approvalNoteRepository.listFor).toHaveBeenCalledWith("c1", "cover", ["T"]);
    expect(a.queues.margin![0]!.note).toMatchObject({ text: "Key customer" });
    expect(a.queues.cover![0]!.note).toMatchObject({ text: "Extra cover bought" });
    vi.mocked(approvalNoteRepository.listFor).mockResolvedValue([]);
  });
});

describe("what cannot be read", () => {
  it("more open haulier invoices than are read at once are named: the list is not all of them", async () => {
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValue({ waiting: [], claimsRead: true, cut: true });
    const a = await read();
    expect(a.notKnown).toEqual(["the newest haulier invoices (there are too many open ones to read at once: the ones that waited longest are listed)"]);
    expect(a.queues.invoice).toEqual([]);
  });

  it("the notices alone leave the margins, and unread claims are named", async () => {
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue({ holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), judged: [judged("A", ["notice"])], haulierOf: new Map() } as never);
    vi.mocked(consignmentRepository.findMany).mockRejectedValueOnce(new Error("down"));
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValue({ waiting: [], claimsRead: false, cut: false });
    const a = await read();
    expect(a.queues).toMatchObject({ margin: [], notice: null, charges: null, invoice: [] });
    expect(a.notKnown).toHaveLength(2);
  });

  it("is null and named, and leaves the other queues", async () => {
    vi.mocked(consignmentService.judgedInWork).mockRejectedValue(new Error("down"));
    vi.mocked(haulierInvoiceService.waitingForApproval).mockRejectedValue(new Error("down"));
    const a = await read();
    expect(a.queues).toMatchObject({ margin: null, notice: null, charges: null, cover: null, invoice: null, haulier: [], buyPrice: [], exception: [] });
    expect(a.notKnown).toHaveLength(2);
  });

  it("says a count is at least that only while a part it is counted over was not read (re-review of system-29)", async () => {
    expect((await read()).countsAtLeast).toEqual({ yours: false, nobody: false });
    // The answers given, and the holidays, are counted over by neither.
    vi.mocked(answerEvents).mockRejectedValueOnce(new Error("down"));
    vi.mocked(czHolidays).mockRejectedValueOnce(new Error("down"));
    const exact = await read();
    expect(exact.notKnown).toHaveLength(2);
    expect(exact.countsAtLeast).toEqual({ yours: false, nobody: false });
    // Who is at work today: what nobody at work may answer, not what the reader may.
    vi.mocked(companyUsersWithRoles).mockRejectedValueOnce(new Error("down"));
    expect((await read()).countsAtLeast).toEqual({ yours: false, nobody: true });
    // The newest invoices, the claims, a queue: both.
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValueOnce({ waiting: [], claimsRead: true, cut: true });
    expect((await read()).countsAtLeast).toEqual({ yours: true, nobody: true });
    vi.mocked(haulierInvoiceService.waitingForApproval).mockResolvedValueOnce({ waiting: [], claimsRead: false, cut: false });
    expect((await read()).countsAtLeast).toEqual({ yours: true, nobody: true });
    vi.mocked(haulierInvoiceService.waitingForApproval).mockRejectedValueOnce(new Error("down"));
    expect((await read()).countsAtLeast).toEqual({ yours: true, nobody: true });
  });

  it("says nobody is missing while the managers are not known", async () => {
    vi.mocked(companyUsersWithRoles).mockRejectedValue(new Error("down"));
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([stored("A", { createdByUserId: "m1" })] as never);
    expect((await read()).queues.margin![0]).toMatchObject({ state: "another", nobodyHere: false });
  });
});

describe("where it stands, for whoever booked it (Owl Council 4, step 4)", () => {
  const view = (queue: string, id: string) => (truckingApprovalNoteGet as unknown as (r: object) => Promise<{ standing: object }>)({ queue, id });
  beforeEach(() => {
    me.role = "user";
    me.userID = "u1";
    return () => void (me.userID = "m1");
  });

  it("names the managers at work who may answer a margin, not who is barred, nor the reader", async () => {
    vi.mocked(consignmentService.load).mockResolvedValue({ c: stored("A", { createdByUserId: "m1" }), trip: null } as never);
    expect((await view("margin", "A")).standing).toEqual({ since: "2026-12-10T08:00:00.000Z", canAnswer: ["Petr"], nobodyHere: false });
    vi.mocked(auth.absencesList).mockResolvedValue({ absences: [{ userId: "m2", fromDate: "2020-01-01", toDate: "2099-01-01" }] } as never);
    expect((await view("margin", "A")).standing).toMatchObject({ canAnswer: [], nobodyHere: true });
  });

  it("goods above the cover: as releaseCover judges it", async () => {
    vi.mocked(tripService.load).mockResolvedValue({ id: "T", createdByUserId: "m2", coverRelease: null, createdAt: new Date("2026-12-11T08:00:00Z") } as never);
    expect((await view("cover", "T")).standing).toEqual({ since: "2026-12-11T08:00:00.000Z", canAnswer: ["Eva"], nobodyHere: false });
  });

  it("says when who may answer cannot be read, never that nobody may", async () => {
    vi.mocked(consignmentService.load).mockResolvedValue({ c: stored("A"), trip: null } as never);
    vi.mocked(companyUsersWithRoles).mockRejectedValueOnce(new Error("auth is down"));
    expect((await view("margin", "A")).standing).toMatchObject({ canAnswer: null, nobodyHere: false });
  });
});

describe("the note for the manager (D15)", () => {
  const save = (req: { queue: string; id: string; text: string }) => (truckingApprovalNoteSave as unknown as (r: typeof req) => Promise<unknown>)(req);

  const written = (text: string) => ({ text, byName: "Jana", byUserId: "m1", at: new Date("2026-12-02T08:00:00.000Z") }) as never;
  beforeEach(() => {
    vi.mocked(consignmentService.load).mockResolvedValue({ c: { marginApproval: null }, trip: null } as never);
    vi.mocked(tripService.load).mockResolvedValue({ coverRelease: null } as never);
  });

  it("is read back while it stands: not once taken back, nor when the last answer came after it", async () => {
    vi.mocked(approvalNoteRepository.find).mockResolvedValue(written("Key customer"));
    expect(await save({ queue: "margin", id: "A", text: "Key customer" })).toEqual({ note: { text: "Key customer", byName: "Jana", at: "2026-12-02T08:00:00.000Z" } });
    vi.mocked(consignmentService.load).mockResolvedValue({ c: { marginApproval: { at: "2026-12-03T08:00:00.000Z" } }, trip: null } as never);
    expect(await save({ queue: "margin", id: "A", text: "Key customer" })).toEqual({ note: null });
    vi.mocked(approvalNoteRepository.find).mockResolvedValue(written(""));
    expect(await save({ queue: "cover", id: "T", text: "" })).toEqual({ note: null });
    vi.mocked(approvalNoteRepository.find).mockResolvedValue(null);
  });

  it("is any user's to write, on a consignment or a trip of their company", async () => {
    me.role = "user";
    await save({ queue: "margin", id: "A", text: " Key customer " });
    expect(consignmentService.load).toHaveBeenCalledWith("c1", "A");
    // Under a refused margin the note asks again.
    expect(consignmentService.askMarginAgain).toHaveBeenCalledWith(expect.anything(), "A", "Key customer", expect.any(Function));
    expect(approvalNoteRepository.save).toHaveBeenCalledWith("c1", "margin", "A", { text: "Key customer", byUserId: "m1", byName: "Jana" });
  });

  it("asking a refused margin again, is written in the asking's own transaction: never one without the other", async () => {
    const tx = { tx: true };
    vi.mocked(consignmentService.askMarginAgain).mockImplementationOnce(async (_a, _id, _text, alsoInTx) => {
      await alsoInTx!(tx as never);
      return true;
    });
    await save({ queue: "margin", id: "A", text: "Key customer" });
    expect(approvalNoteRepository.save).toHaveBeenCalledTimes(1);
    expect(approvalNoteRepository.save).toHaveBeenCalledWith("c1", "margin", "A", { text: "Key customer", byUserId: "m1", byName: "Jana" }, tx);
  });

  it("is refused for another queue, and when longer than 500 characters", async () => {
    await expect(save({ queue: "invoice", id: "A", text: "x" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(save({ queue: "cover", id: "A", text: "x".repeat(501) })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(approvalNoteRepository.save).not.toHaveBeenCalled();
  });
});

describe("the answers given", () => {
  it("say when the job's Handled By could not be read then: they were not told", async () => {
    const answer = (id: string, more: object) => ({ id, at: new Date("2026-12-15T08:00:00Z"), byName: "Eva", payload: { changes: {}, reason: "ok", answer: { title: "Margin approved · A", href: "/x", to: ["u1"], ...more } } });
    vi.mocked(answerEvents).mockResolvedValueOnce([answer("a1", {}), answer("a2", { handlersUnread: true })] as never);
    expect((await read()).answered!.map((a) => [a.id, a.handlersNotTold])).toEqual([["a1", false], ["a2", true]]);
  });
});

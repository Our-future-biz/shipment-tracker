import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-cockpit (Council Outlay 16, step 2): who may read it, what it passes on, and that a
// part that cannot be read is named and is never a 0.
const auth = vi.hoisted(() => ({ role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: auth.role }) }));
vi.mock("~encore/clients", () => ({ auth: { absencesList: vi.fn(), usersList: vi.fn() }, shipments: { _internalShipmentBasics: vi.fn() } }));
vi.mock("../repositories/event.repository", () => ({ lastTouched: vi.fn() }));
// The list's own view rule, reduced to a mark on the item: what each view holds is the list's to test.
vi.mock("../services/consignment.service", () => ({
  consignmentService: { judgedInWork: vi.fn() },
  inView: (i: { views?: string[] }, view: string) => !!i.views?.includes(view),
}));
vi.mock("../services/goChecklist.service", () => ({ goChecklistOf: vi.fn() }));
vi.mock("../services/haulier.service", () => ({ haulierService: { list: vi.fn(), waitingForApproval: vi.fn(async () => []) } }));
vi.mock("../services/newHaulierCompanies", () => ({ newHaulierCompanies: vi.fn(async () => []) }));
vi.mock("../services/managersAudit.service", () => ({ truckingManagersAuditService: { line: vi.fn(async () => ({ days: 7, items: [] })) } }));
vi.mock("../services/managersResult.service", () => ({ truckingManagersResultService: {} }));
vi.mock("../services/truckingOutbox.service", () => ({ STALE_PENDING_MINUTES: 10 }));
vi.mock("../repositories/haulierOpenWork.repository", () => ({ haulierOpenWorkRepository: { openWorkOf: vi.fn() } }));
vi.mock("../repositories/truckingOutbox.repository", () => ({ truckingOutboxRepository: { unsentByConsignment: vi.fn() } }));

import { auth as authClient, shipments } from "~encore/clients";
import { truckingManagersCockpit } from "../controllers/truckingManagersCockpit.controller";
import { haulierOpenWorkRepository } from "../repositories/haulierOpenWork.repository";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import { consignmentService } from "../services/consignment.service";
import { goChecklistOf } from "../services/goChecklist.service";
import { haulierService } from "../services/haulier.service";

const read = (req: { scope?: string; signal?: string; person?: string; customer?: string } = {}) => (truckingManagersCockpit as unknown as (r: typeof req) => ReturnType<typeof truckingManagersCockpit>)(req).then((r) => r.cockpit);

const row = (id: string, over: object = {}, kinds: string[] = []) => ({
  item: { id, ref: id, shipmentId: `s${id}`, status: "BOOKED", customerId: "cust-1", customerName: "Alfa", pickupDate: "2026-11-18", ...over },
  signals: kinds.map((kind) => ({ kind, text: kind, urgent: true, since: null })),
});
const inWork = (over: object = {}) => ({
  day: "2026-11-18",
  judged: [
    row("A", { views: ["pickupToday", "adrSoon"] }, ["no_haulier"]),
    row("B", { views: ["pickupToday"], customerId: "cust-2" }, ["late"]),
    row("C", { customerId: "cust-1" }),
    // Picked up: who it is for is no longer asked about.
    row("D", { status: "DELIVERED", customerId: "cust-3" }),
  ],
  flags: {},
  screenings: new Map([["cust-1", "none"], ["cust-2", "clear"], ["cust-3", "none"], ["h1", "due"]]),
  haulierOf: new Map([["A", "h1"], ["B", "h1"]]),
  holidays: [],
  holidaysKnown: true,
  claimsKnown: true,
  ltlWithoutHub: ["A", "C"],
  coverUnchecked: ["B"],
  ...over,
});
const held = (over: object = {}) => vi.mocked(consignmentService.judgedInWork).mockResolvedValue(inWork(over) as never);

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = "manager";
  held();
  // Jana handles A and D, nobody B; Shipments no longer has C's job.
  vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: "sA", personInCharge: "Jana@firma.cz", holidayCover: "" }, { id: "sB", personInCharge: "", holidayCover: "" }, { id: "sD", personInCharge: "jana@firma.cz", holidayCover: "" }] } as never);
  vi.mocked(authClient.usersList).mockResolvedValue({ users: [{ id: "u2", email: "jana@firma.cz", displayName: "Jana", role: "user" }] } as never);
  vi.mocked(authClient.absencesList).mockResolvedValue({ absences: [{ userEmail: "jana@firma.cz", fromDate: "2026-11-18", toDate: "2026-11-20", coverEmail: null }] } as never);
  vi.mocked(haulierService.list).mockResolvedValue([{ customerId: "h1", hasProfile: true, issues: [{ code: "blocked" }], insuranceValidTo: null, licenceValidTo: null }] as never);
  vi.mocked(haulierOpenWorkRepository.openWorkOf).mockResolvedValue([{}, {}, {}] as never);
  vi.mocked(truckingOutboxRepository.unsentByConsignment).mockResolvedValue([
    { consignmentId: "k1", ref: "TCZ1", failed: 2, waiting: 1 },
    { consignmentId: "k2", ref: "TCZ2", failed: 0, waiting: 4 },
  ]);
  vi.mocked(goChecklistOf).mockResolvedValue({ ready: false, items: [{ title: "Settings confirmed", state: "todo" }, { title: "Haulier prices", state: "warn" }] } as never);
});

describe("who may read it", () => {
  it.each(["user", "warehouse"])("not a %s account", async (role) => {
    auth.role = role;
    await expect(read()).rejects.toMatchObject({ code: "permission_denied" });
    expect(consignmentService.judgedInWork).not.toHaveBeenCalled();
  });
  it.each(["manager", "admin", "superadmin"])("a %s", async (role) => {
    auth.role = role;
    await expect(read()).resolves.toMatchObject({ today: "2026-11-18" });
  });
});

describe("the answer", () => {
  it("counts the list tiles by the list's views, and fills the cards and lines", async () => {
    expect(await read()).toMatchObject({
      lists: { pickupToday: 2, pickupNext: 0, onRoad: 0, deliveryToday: 0, atWarehouse: 0, adrSoon: 1, expressSoon: 0 },
      signals: { noTruck: 1, late: 1, nobody: 1 },
      peopleKnown: true,
      // A and D.
      away: { people: 1, jobs: 2 },
      urgent: { total: 2 },
      // One customer of two consignments, one haulier of two: each company once.
      screening: { customers: 1, hauliers: 1 },
      hauliers: { blocked: 1, blockedOpenTrips: 3 },
      health: { staleMinutes: 10, waiting: 5, failed: 2, failedConsignments: 1, failedOn: [{ id: "k1", ref: "TCZ1" }] },
      setupToDo: ["Settings confirmed"],
      claimsKnown: true,
      ltlWithoutHub: 2,
      notKnown: [],
    });
    expect(haulierOpenWorkRepository.openWorkOf).toHaveBeenCalledWith("c1", ["h1"]);
  });

  it("narrows to FTL or LTL and to a signal, and refuses an unknown one", async () => {
    const cockpit = await read({ scope: "LTL", signal: "late" });
    expect(consignmentService.judgedInWork).toHaveBeenCalledWith(expect.objectContaining({ companyID: "c1" }), "LTL");
    expect(cockpit.urgent.rows.map((r) => r.ref)).toEqual(["B"]);
    expect(cockpit.signals.noTruck).toBe(1);
    await expect(read({ scope: "ftl" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(read({ signal: "toString" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("narrowed to a person", () => {
  it("holds only the consignments of the jobs they handle, on every tile; the company's lines stay whole", async () => {
    const jana = await read({ person: " Jana@firma.cz " });
    expect(jana).toMatchObject({ lists: { pickupToday: 1 }, signals: { noTruck: 1, late: 0, nobody: 0 }, urgent: { total: 1, rows: [{ ref: "A", handledBy: "Jana@firma.cz" }] }, hauliers: { blocked: 1 }, away: { people: 1 } });
    // The groupage waiting for our warehouse's address is theirs too, not the company's (2).
    expect(jana.ltlWithoutHub).toBe(1);
    expect((await read({ person: "nobody" })).urgent.rows.map((r) => r.ref)).toEqual(["B"]);
    expect((await read({ person: "nobody" })).ltlWithoutHub).toBe(0);
    expect((await read({ person: "petr@firma.cz" })).urgent.total).toBe(0);
  });

  it("or to a customer, who can still be changed for another (Owl Council 4, K18)", async () => {
    const theirs = await read({ customer: "cust-2" });
    expect(theirs).toMatchObject({ lists: { pickupToday: 1 }, signals: { noTruck: 0, late: 1 }, urgent: { total: 1, rows: [{ ref: "B" }] }, coverUnchecked: 1, ltlWithoutHub: 0 });
    expect(theirs.customers.map((c) => c.id)).toEqual((await read()).customers.map((c) => c.id));
    // Of Jana's, not of everyone's.
    expect((await read({ person: "jana@firma.cz" })).customers.map((c) => c.id)).not.toContain("cust-2");
    expect((await read({ customer: "gone" })).urgent.total).toBe(0);
  });

  it("fails while the jobs' people cannot be read, and the whole page only says so", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockRejectedValue(new Error("down"));
    await expect(read({ person: "jana@firma.cz" })).rejects.toMatchObject({ code: "unavailable" });
    expect(await read()).toMatchObject({ peopleKnown: false, away: null, signals: { nobody: 0 }, urgent: { total: 2, rows: [{ handledBy: null }, { handledBy: null }] }, notKnown: ["who handles the jobs"] });
  });
});

describe("a part that cannot be read", () => {
  it("does not count who is away without the users: a cover who left would pass for one", async () => {
    vi.mocked(authClient.usersList).mockRejectedValue(new Error("down"));
    expect(await read()).toMatchObject({ away: null, notKnown: ["who is away"] });
  });

  it("is named and null, and the cards are there", async () => {
    vi.mocked(haulierService.list).mockRejectedValue(new Error("Customer Database down"));
    vi.mocked(truckingOutboxRepository.unsentByConsignment).mockRejectedValue(new Error("down"));
    vi.mocked(goChecklistOf).mockRejectedValue(new Error("down"));
    vi.mocked(authClient.absencesList).mockRejectedValue(new Error("down"));
    held({ holidaysKnown: false, claimsKnown: false, screenings: new Map([["cust-1", "unread"]]) });
    const cockpit = await read();
    expect(cockpit).toMatchObject({ away: null, hauliers: null, health: null, setupToDo: null, screening: null, claimsKnown: false, urgent: { total: 2 } });
    expect(cockpit.notKnown).toHaveLength(7);
  });

  it("is the whole answer when the consignments themselves cannot be read", async () => {
    vi.mocked(consignmentService.judgedInWork).mockRejectedValue(new Error("down"));
    await expect(read()).rejects.toThrow("down");
  });
});

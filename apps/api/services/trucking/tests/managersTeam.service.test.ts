import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-team (Council Outlay 16, step 8): who may read it, and that a part that cannot be read is
// named and null; without the jobs' people there is no answer.
const role = vi.hoisted(() => ({ is: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: role.is }) }));
vi.mock("~encore/clients", () => ({ auth: { absencesList: vi.fn(), usersList: vi.fn() }, shipments: { _internalShipmentBasics: vi.fn() }, holidays: { _internalHolidaysLastChange: vi.fn(async () => ({ at: "h1" })) } }));
vi.mock("../services/consignment.service", () => ({ consignmentService: { judgedInWork: vi.fn() }, inView: () => false }));
vi.mock("../repositories/event.repository", () => ({ lastTouched: vi.fn(), lastEventId: vi.fn(async () => "e1") }));

import { auth, shipments } from "~encore/clients";
import { truckingManagersTeam } from "../controllers/truckingManagersTeam.controller";
import { lastTouched } from "../repositories/event.repository";
import { consignmentService } from "../services/consignment.service";
import { forgetInWork } from "../services/sharedInWork";

const read = () => (truckingManagersTeam as unknown as () => ReturnType<typeof truckingManagersTeam>)().then((r) => r.team);
const item = (id: string, shipmentId: string) => ({ item: { id, ref: id, shipmentId, jobNumber: "CZ1", scope: "FTL", status: "BOOKED", pickupDate: "2026-11-18", createdAt: "2026-11-02T08:00:00Z" }, signals: [] });

const inWork = (over: object = {}) => ({ day: "2026-11-18", judged: [item("A", "s1"), item("B", "s1"), item("C", "s2")], flags: {}, holidays: [], holidaysKnown: true, claimsKnown: true, stopDaysKnown: true, screenings: new Map(), ltlWithoutHub: [], coverUnchecked: [], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  forgetInWork();
  role.is = "manager";
  vi.mocked(consignmentService.judgedInWork).mockResolvedValue(inWork() as never);
  vi.mocked(shipments._internalShipmentBasics).mockResolvedValue({ shipments: [{ id: "s1", personInCharge: "jana@firma.cz", holidayCover: "" }, { id: "s2", personInCharge: "", holidayCover: "" }] } as never);
  vi.mocked(auth.usersList).mockResolvedValue({ users: [{ id: "u1", email: "Jana@firma.cz", displayName: "Jana", role: "user" }] } as never);
  vi.mocked(auth.absencesList).mockResolvedValue({ absences: [{ userEmail: "Jana@firma.cz", fromDate: "2026-11-18", toDate: "2026-11-19", coverEmail: null }] } as never);
  vi.mocked(lastTouched).mockResolvedValue(new Map());
});

describe("who may read it", () => {
  it.each(["user", "warehouse"])("not a %s account", async (is) => {
    role.is = is;
    await expect(read()).rejects.toMatchObject({ code: "permission_denied" });
    expect(consignmentService.judgedInWork).not.toHaveBeenCalled();
  });
});

describe("the answer", () => {
  it("asks Shipments once for each job, and the users, absences and last changes", async () => {
    expect(await read()).toMatchObject({
      today: "2026-11-18",
      people: [{ handledBy: "jana@firma.cz", isUser: true, consignments: 2, jobs: [{ id: "s1" }], awayUntil: "2026-11-19", uncovered: 1, notTouched: 2 }, { handledBy: "", consignments: 1 }],
      withoutJob: 0,
      notKnown: [],
    });
    expect(shipments._internalShipmentBasics).toHaveBeenCalledExactlyOnceWith({ ids: ["s1", "s2"] });
    expect(auth.absencesList).toHaveBeenCalledWith({ since: "2026-11-18" });
    expect(lastTouched).toHaveBeenCalledWith("c1", ["A", "B", "C"]);
  });

  it("names what could not be read, and never says it is none", async () => {
    vi.mocked(auth.usersList).mockRejectedValue(new Error("down"));
    vi.mocked(auth.absencesList).mockRejectedValue(new Error("down"));
    vi.mocked(lastTouched).mockRejectedValue(new Error("down"));
    const team = await read();
    expect(team.people[0]).toMatchObject({ consignments: 2, isUser: null, awayUntil: null, notTouched: null });
    expect(team.notKnown).toHaveLength(3);
  });

  it("names the public holidays at the stops abroad when they could not be read", async () => {
    vi.mocked(consignmentService.judgedInWork).mockResolvedValue(inWork({ stopDaysKnown: false }) as never);
    expect((await read()).notKnown).toEqual(["the public holidays at the stops abroad"]);
  });

  it("fails when the jobs' people cannot be read: a team of nobody would be a guess", async () => {
    vi.mocked(shipments._internalShipmentBasics).mockRejectedValue(new Error("down"));
    await expect(read()).rejects.toMatchObject({ code: "unavailable" });
  });
});

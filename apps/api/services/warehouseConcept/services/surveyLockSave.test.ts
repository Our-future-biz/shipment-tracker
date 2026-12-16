import { beforeEach, describe, expect, it, vi } from "vitest";

// The server half of the survey lock (WHC-0984): export cargo surveyed at receipt at position level, then stuffed into
// a container that left. A save of that container's receipt survey is a save over the position-level one: a user is
// refused, a manager saves with a reason and History keeps what the position-level survey said. The record's reads
// and writes are replaced: no database, no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("~encore/clients", () => ({}));
vi.mock("encore.dev/pubsub", () => ({ Topic: class { publish = vi.fn(); } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
vi.mock("../db/db", () => ({ db: {} }));
const { findById, conditionalUpdate } = vi.hoisted(() => ({ findById: vi.fn(), conditionalUpdate: vi.fn() }));
vi.mock("../repositories/gateMovement.repository", () => ({
  gateMovementRepository: { findById, conditionalUpdate, dropPickupLine: vi.fn(async () => undefined), ensurePickupLine: vi.fn(async () => undefined) },
  hasStamp: vi.fn(() => true),
  hasStampSql: {},
  overrideClearedWithLine: vi.fn(),
}));
vi.mock("./users", () => ({ userName: vi.fn(async () => "Max"), isManager: vi.fn(() => true) }));

import { gateMovementService } from "./gateMovement.service";

const COMPANY = "c0c0c0c0-0000-4000-8000-000000000000";
const MOVEMENT = "33333333-3333-4333-8333-333333333333";
const RECEIPT = "Receipt — survey on gate in";

/** Export cargo surveyed at receipt at position level (4 damaged), stuffed into a container that has left. */
const left = () => ({
  id: MOVEMENT,
  colli: 10,
  impRelease: null,
  leftAt: new Date("2026-12-15T09:00:00.000Z"),
  surveys: [{ container: "", phase: RECEIPT, damaged: 4, lost: 0, lines: [], driverNote: "", warehouseNote: "", surveyedAt: "2026-12-14T07:00:00.000Z", surveyedBy: "Eva" }],
  events: [],
});
const containerSurvey = { container: "TGHU2205539", phase: RECEIPT, damaged: 0, lost: 0, lines: [], driverNote: "", warehouseNote: "" };

describe("a container's receipt survey of cargo that left, surveyed at position level", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findById.mockResolvedValue(left());
    conditionalUpdate.mockResolvedValue(left());
    vi.spyOn(gateMovementService, "get").mockResolvedValue({ id: MOVEMENT } as Awaited<ReturnType<typeof gateMovementService.get>>);
  });

  it("is refused to a user, and nothing is written", async () => {
    await expect(gateMovementService.saveSurveyWithOutcome(MOVEMENT, COMPANY, "u1", containerSurvey, { role: "user" })).rejects.toMatchObject({
      code: "permission_denied",
      message: "The survey (receipt, TGHU2205539) is evidence of cargo that has left — only a manager changes it now, with a reason",
    });
    expect(findById).toHaveBeenCalledWith(MOVEMENT, COMPANY);
    expect(conditionalUpdate).not.toHaveBeenCalled();
  });

  it("needs a manager's reason", async () => {
    await expect(gateMovementService.saveSurveyWithOutcome(MOVEMENT, COMPANY, "u1", containerSurvey, { role: "manager" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(conditionalUpdate).not.toHaveBeenCalled();
  });

  it("is saved by a manager with a reason, History keeping what the position-level survey said", async () => {
    const res = await gateMovementService.saveSurveyWithOutcome(MOVEMENT, COMPANY, "u1", containerSurvey, { role: "manager", evidenceReason: "recount at the quay" });
    expect(res.outcome).toBe("saved");
    const [, , , events] = conditionalUpdate.mock.calls[0]!;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "surveyReplaced", label: "Survey saved over the earlier one (receipt, TGHU2205539)", by: "Max" });
    expect(events[0].detail).toMatch(/^was \(position level\) 4 damaged, 0 lost by Eva at .+ · now 0 damaged, 0 lost · reason: recount at the quay$/);
  });
});

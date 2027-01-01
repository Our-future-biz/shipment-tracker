import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ add: vi.fn(), fillers: vi.fn(), note: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: { _internalNoteFromShipment: m.note } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana Nová" }));
vi.mock("../../repositories/coLoadingFillerCall.repository", () => ({ coLoadingFillerCallRepository: { add: m.add } }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: { fillers: m.fillers } }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: { get: async () => ({ name: "Import" }) } }));

import { coLoadingFillerCallService as service } from "../../services/coLoadingFillerCall.service";

// Council Outlay 19, S9.
const ACTOR = { userID: "u1", companyID: "co" };
beforeEach(() => {
  vi.clearAllMocks();
  m.fillers.mockResolvedValue({ customers: [{ customerId: "a", notSeen: true, lastDeparture: "2026-12-01" }, { customerId: "b", notSeen: false, lastDeparture: "2026-12-20" }, { customerId: null, notSeen: true }] });
});

describe("a call to a customer not seen", () => {
  it("is kept on the service, and as a call in the customer's log", async () => {
    expect((await service.called("s", { customerId: "A", note: " Back in March " }, ACTOR)).logged).toBe(true);
    expect(m.add).toHaveBeenCalledWith("co", { serviceId: "s", customerId: "a", note: "Back in March", calledById: "u1", calledByName: "Jana Nová" });
    expect(m.note).toHaveBeenCalledWith({ customerId: "a", type: "Call", content: "Called about Import: nothing on our sailings since 01.12.2026 · Back in March" });
  });
  it("stands when the log could not be reached, and says so", async () => {
    m.note.mockRejectedValueOnce(new Error("down"));
    expect((await service.called("s", { customerId: "a", note: "" }, ACTOR)).logged).toBe(false);
    expect(m.add).toHaveBeenCalledTimes(1);
  });
  it("is refused for one seen again, one not on the list, and a note too long: nothing is written", async () => {
    await expect(service.called("s", { customerId: "b", note: "" }, ACTOR)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.called("s", { customerId: "x", note: "" }, ACTOR)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.called("s", { customerId: "a", note: "x".repeat(501) }, ACTOR)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(m.add).not.toHaveBeenCalled();
    expect(m.note).not.toHaveBeenCalled();
  });
});

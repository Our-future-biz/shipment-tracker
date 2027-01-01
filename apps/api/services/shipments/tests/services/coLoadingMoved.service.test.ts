import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), shipmentFacts: vi.fn(), peopleOf: vi.fn() }));
const services = vi.hoisted(() => ({ requireOpen: vi.fn() }));
const copies = vi.hoisted(() => ({ copy: vi.fn() }));
const masterJob = vi.hoisted(() => ({ copyFacts: vi.fn() }));
const todo = vi.hoisted(() => ({ keep: vi.fn() }));
const chat = vi.hoisted(() => ({ post: vi.fn(), users: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: chat.users }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: chat.post } }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: services }));
vi.mock("../../services/coLoadingTodo.service", () => ({ coLoadingTodoService: todo }));
vi.mock("../../services/coLoadingCopy.service", () => ({ coLoadingCopyService: copies }));
vi.mock("../../services/coLoadingMasterJob.service", () => ({ coLoadingMasterJobService: masterJob }));

import { APIError } from "encore.dev/api";
import { coLoadingMovedService as service } from "../../services/coLoadingMoved.service";

// "The sailing moved" (Council Outlay 19, K1) against stand-ins: the Master Job, the shipments and their chats in one step,
// one refused not stopping the others, and a chat line only where something really changed.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SAILING = "22222222-2222-4222-8222-222222222222";
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const [A, B] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000b2"];
const fact = (id: string, estimatedDeparture: string) => ({ id, jobNumber: id === A ? "CZ1" : "CZ2", vessel: "MSC Anna", voyage: "445W", estimatedDeparture, closingDate: null, estimatedArrival: null });
const CHANGES = [{ field: "estimatedDeparture", old: "2026-12-05", next: "2026-12-10" }];

beforeEach(() => {
  vi.resetAllMocks();
  repo.get.mockResolvedValue({ id: SAILING, serviceId: "svc", vessel: "MSC Anna", voyage: "445W" });
  repo.shipmentFacts.mockResolvedValueOnce([fact(A, "2026-12-05"), fact(B, "2026-12-05")]).mockResolvedValue([fact(A, "2026-12-10"), fact(B, "2026-12-05")]);
  repo.peopleOf.mockImplementation(async (id: string) => ({ jobNumber: id === A ? "CZ1" : "CZ2", personInCharge: "", salesPerson: "" }));
  copies.copy.mockResolvedValue({ copied: 1, refused: [{ jobNumber: "CZ2", reason: "Locked." }] });
  chat.users.mockResolvedValue([]);
});

describe("carrying a sailing's change", () => {
  it("changes the Master Job and the shipments, and writes in the chats of those really changed", async () => {
    expect(await service.carry(SAILING, { shipmentIds: [A, B], masterJob: CHANGES, chat: true }, USER)).toEqual({ copied: 1, refused: [{ jobNumber: "CZ2", reason: "Locked." }], masterJob: { changed: true }, told: 1, notTold: [] });
    expect(masterJob.copyFacts).toHaveBeenCalledWith(SAILING, CHANGES, USER);
    expect(chat.post.mock.calls.map((c) => (c[1] as { shipmentId: string }).shipmentId)).toEqual([A]);
  });

  it("still changes the shipments when the Master Job refuses, and says why it did", async () => {
    masterJob.copyFacts.mockRejectedValue(APIError.permissionDenied("Ask its Person in Charge."));
    expect(await service.carry(SAILING, { shipmentIds: [A], masterJob: CHANGES, chat: false }, USER)).toMatchObject({ copied: 1, masterJob: { changed: false, reason: "Ask its Person in Charge." } });
    expect(chat.post).not.toHaveBeenCalled();
    // Kept on the sailing, to be put right by hand.
    expect(todo.keep).toHaveBeenCalledWith(SAILING, ["The Master Job does not have the sailing's new vessel and dates - Ask its Person in Charge."], USER);
  });

  it("names whose chat could not be written, and refuses a step with nothing ticked", async () => {
    chat.post.mockRejectedValue(new Error("down"));
    expect(await service.carry(SAILING, { shipmentIds: [A], chat: true }, USER)).toMatchObject({ told: 0, notTold: ["CZ1"] });
    expect(todo.keep).toHaveBeenCalledWith(SAILING, [expect.stringContaining("CZ1: that the sailing moved could not be written in the chat")], USER);
    await expect(service.carry(SAILING, { shipmentIds: [], chat: true }, USER)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("writes nothing while the service is closed, nor on a sailing the company does not have", async () => {
    services.requireOpen.mockRejectedValue(APIError.failedPrecondition("closed"));
    await expect(service.carry(SAILING, { shipmentIds: [A], chat: true }, USER)).rejects.toMatchObject({ code: "failed_precondition" });
    repo.get.mockResolvedValue(null);
    await expect(service.carry(SAILING, { shipmentIds: [A], chat: true }, USER)).rejects.toMatchObject({ code: "not_found" });
    expect(copies.copy).not.toHaveBeenCalled();
  });
});

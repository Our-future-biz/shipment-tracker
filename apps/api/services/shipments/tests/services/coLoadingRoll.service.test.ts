import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ get: vi.fn(), shipmentFacts: vi.fn(), peopleOf: vi.fn(), boxShipments: vi.fn() }));
const sailings = vi.hoisted(() => ({ moveShipment: vi.fn(), moveShipments: vi.fn(), setStage: vi.fn() }));
const shipments = vi.hoisted(() => ({ update: vi.fn() }));
const copy = vi.hoisted(() => ({ facts: vi.fn(), copy: vi.fn() }));
const masterJobs = vi.hoisted(() => ({ unlinkShipment: vi.fn(), update: vi.fn() }));
const chat = vi.hoisted(() => ({ post: vi.fn(), users: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/shipmentComment.repository", () => ({ shipmentCommentRepository: { createForCompany: chat.post } }));
vi.mock("../../../../lib/companyUsers", () => ({ companyUsers: chat.users }));
vi.mock("../../services/coLoadingSailing.service", () => ({ coLoadingSailingService: sailings }));
vi.mock("../../services/coLoadingCopy.service", () => ({ coLoadingCopyService: copy }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: masterJobs }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));

import { APIError } from "encore.dev/api";
import { actualDepartureRefusal, rolledNotice } from "../../lib/coLoadingRoll";
import { coLoadingDepartureService as departure, coLoadingRollService as service } from "../../services/coLoadingRoll.service";

// A roll (Owl Council 2, L4, T3, S1, S2): the move is the sailing service's; what is asked with it
// - off the old Master Job, the new sailing's dates - is best effort and said, and the shipment's
// Person in Charge and Sales Person are told in its chat.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const [FROM, TO] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const [A, B] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000a2"];
const MCZ = "33333333-3333-4333-8333-333333333333";
const USER = { userID: "u-user", companyID: COMPANY, role: "user" };
const sailing = (id: string, vessel: string, more = {}) => ({ id, vessel, voyage: "", masterJobId: null as string | null, ...more });
const fact = (id: string, jobNumber: string, masterJobId: string | null = null) => ({ id, jobNumber, masterJobId });
const both = { copyFacts: true, leaveMasterJob: true };

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockImplementation(async (id: string) => (id === FROM ? sailing(FROM, "WEEK 51", { masterJobId: MCZ }) : id === TO ? sailing(TO, "WEEK 52") : null));
  repo.shipmentFacts.mockResolvedValue([fact(A, "CZLCL00000001", MCZ), fact(B, "CZLCL00000002"), fact("other", "CZLCL00000009", MCZ)]);
  repo.peopleOf.mockImplementation(async (id: string) => ({ jobNumber: id === A ? "CZLCL00000001" : "CZLCL00000002", personInCharge: "pic@x.cz", holidayCover: "", salesPerson: "sales@x.cz" }));
  sailings.moveShipments.mockResolvedValue({ moved: 2 });
  copy.facts.mockResolvedValue([{ shipmentId: A, jobNumber: "CZLCL00000001", skipped: null, changes: [], mismatches: [] }, { shipmentId: B, jobNumber: "CZLCL00000002", skipped: null, changes: [], mismatches: [] }]);
  copy.copy.mockResolvedValue({ copied: 2, refused: [] });
  chat.users.mockResolvedValue([
    { id: "u-pic", email: "pic@x.cz", displayName: "Petra" },
    { id: "u-sales", email: "sales@x.cz", displayName: "Standa" },
    { id: "u-user", email: "me@x.cz", displayName: "Jana" },
  ]);
});

describe("a roll with everything asked", () => {
  it("moves by the sailing's own rules first, then takes the shipments off the old Master Job, copies the new sailing's facts and tells their people", async () => {
    const outcome = await service.move(FROM, [A, B], TO, " Box full ", both, USER);
    expect(sailings.moveShipments).toHaveBeenCalledWith(FROM, [A, B], TO, " Box full ", USER);
    // Only the one that sat on the old sailing's Master Job leaves it.
    expect(masterJobs.unlinkShipment.mock.calls).toEqual([[MCZ, COMPANY, A]]);
    expect(copy.copy).toHaveBeenCalledWith(TO, [A, B], USER);
    expect(outcome).toEqual({ moved: 2, copied: 2, leftMasterJob: 1, notes: [] });
    expect(chat.post).toHaveBeenCalledTimes(2);
    const [, first] = chat.post.mock.calls[0] as unknown as [string, { shipmentId: string; message: string; mentionedUserIds: string[]; authorId: string }];
    expect(first).toMatchObject({ shipmentId: A, authorId: "u-user", mentionedUserIds: ["u-pic", "u-sales"] });
    expect(first.message).toBe("CZLCL00000001 was moved from Co-Loading sailing WEEK 51 to WEEK 52: Box full\nIts vessel and dates are the new sailing's. The customer is still to be told.\n@Petra @Standa");
  });

  it("moves one shipment through the single move, with its own wording of a refusal", async () => {
    await service.move(FROM, [A], TO, "Late cargo", both, USER, true);
    expect(sailings.moveShipment).toHaveBeenCalledWith(FROM, A, TO, "Late cargo", USER);
    expect(sailings.moveShipments).not.toHaveBeenCalled();
  });

  it("does nothing more when the move itself is refused", async () => {
    sailings.moveShipments.mockRejectedValue(APIError.invalidArgument("Say why the shipment is moved."));
    await expect(service.move(FROM, [A, B], TO, "", both, USER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(copy.copy).not.toHaveBeenCalled();
    expect(chat.post).not.toHaveBeenCalled();
  });
});

describe("a roll with less asked, or less done", () => {
  it("leaves the Master Job and the dates alone when not asked, says so, and warns the people in the chat", async () => {
    const outcome = await service.move(FROM, [A, B], TO, "Box full", { copyFacts: false, leaveMasterJob: false }, USER);
    expect(masterJobs.unlinkShipment).not.toHaveBeenCalled();
    expect(copy.copy).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ moved: 2, copied: 0, leftMasterJob: 0, notes: ["1 shipment is still on the Master Job of WEEK 51: its Master B/L and dates keep being written to it."] });
    const [, first] = chat.post.mock.calls[0] as unknown as [string, { message: string }];
    expect(first.message).toContain("Check before the customer is told: its vessel and dates were not changed, and it is still on the Master Job of WEEK 51.");
  });

  it("keeps the move when a follow-up fails, and names what was not done", async () => {
    masterJobs.unlinkShipment.mockRejectedValue(APIError.failedPrecondition("The Master Job is locked."));
    copy.copy.mockResolvedValue({ copied: 1, refused: [{ jobNumber: "CZLCL00000002", reason: "Only its Person in Charge changes it." }] });
    const outcome = await service.move(FROM, [A, B], TO, "Box full", both, USER);
    expect(outcome.moved).toBe(2);
    expect(outcome.notes).toEqual([
      "CZLCL00000001 could not be taken off the Master Job of WEEK 51: The Master Job is locked.",
      "CZLCL00000002: the new sailing's vessel and dates were not written - Only its Person in Charge changes it.",
    ]);
    chat.post.mockRejectedValue(new Error("chat down"));
    expect((await service.move(FROM, [A, B], TO, "Box full", both, USER)).notes).toContain("The shipments' people could not be told in their chats: tell them yourself.");
  });

  it("says when a shipment's dates are left as they are because the copy skips it", async () => {
    copy.facts.mockResolvedValue([{ shipmentId: A, jobNumber: "CZLCL00000001", skipped: "Has departed already.", changes: [], mismatches: [] }]);
    copy.copy.mockResolvedValue({ copied: 0, refused: [] });
    const outcome = await service.move(FROM, [A], TO, "Box full", both, USER, true);
    expect(outcome.notes).toContain("CZLCL00000001: its vessel and dates were left as they are - Has departed already.");
  });
});

describe("the line that tells a moved shipment's people", () => {
  const users = [
    { id: "u-pic", email: "pic@x.cz", displayName: "Petra" },
    { id: "u-sales", email: "sales@x.cz", displayName: "" },
  ];
  const shipment = { jobNumber: "CZLCL00000001", personInCharge: "pic@x.cz — Petra", salesPerson: "sales@x.cz" };

  it("tags the Person in Charge and the Sales Person, never the one who moved it, and each once", () => {
    expect(rolledNotice(shipment, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, { copied: true, onOldMasterJob: false }, users, "u-pic").tagged.map((u) => u.id)).toEqual(["u-sales"]);
    const same = rolledNotice({ ...shipment, salesPerson: "pic@x.cz" }, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, { copied: true, onOldMasterJob: false }, users, "u-other");
    expect(same.tagged.map((u) => u.id)).toEqual(["u-pic"]);
    expect(same.message.endsWith("@Petra")).toBe(true);
  });

  it("tags nobody it does not know, and says what still shows the old sailing", () => {
    const notice = rolledNotice({ jobNumber: "", personInCharge: "", salesPerson: "gone@x.cz" }, { from: "WEEK 51", to: "WEEK 52", reason: "Box full" }, { copied: true, onOldMasterJob: true }, users, "u-other");
    expect(notice.tagged).toEqual([]);
    expect(notice.message).toBe("This shipment was moved from Co-Loading sailing WEEK 51 to WEEK 52: Box full\nCheck before the customer is told: it is still on the Master Job of WEEK 51.");
  });
});

describe("Departed in one step, with the actual departure (Owl Council 2, L13)", () => {
  const cargo = (id: string, jobNumber: string, more = {}) => ({ id, jobNumber, status: "Booked [IMP]", loadState: "loaded", masterJobId: null as string | null, actualDeparture: null as string | null, ...more });
  const OTHER_MCZ = "44444444-4444-4444-8444-444444444444";

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-11-26T10:00:00Z") });
    sailings.setStage.mockResolvedValue({ id: FROM, stage: "departed" });
    repo.boxShipments.mockResolvedValue([
      cargo(A, "CZLCL00000001", { masterJobId: MCZ }),
      cargo(B, "CZLCL00000002"),
      cargo("c", "CZLCL00000003", { loadState: "short_shipped" }),
      cargo("d", "CZLCL00000004", { status: "Cancelled Shipment" }),
      cargo("e", "CZLCL00000005", { masterJobId: OTHER_MCZ }),
      cargo("f", "CZLCL00000006", { actualDeparture: "2026-11-25" }),
    ]);
  });

  it("sets the stage by the sailing's own rules, then writes the day to the Master Job and to each loaded shipment in none", async () => {
    const answer = await departure.setStage(FROM, "departed", true, "2026-11-25", USER);
    expect(sailings.setStage).toHaveBeenCalledWith(FROM, "departed", USER, true);
    // The Master Job carries it to its houses; the one left behind and the cancelled one get none.
    expect(masterJobs.update.mock.calls).toEqual([[MCZ, COMPANY, { actualDeparture: "2026-11-25" }, "u-user"]]);
    expect(shipments.update.mock.calls).toEqual([[B, COMPANY, { actualDeparture: "2026-11-25" }, "u-user", "user"]]);
    // A, B, and the one that carried the day already; another Master Job's house is named.
    expect(answer).toMatchObject({ stage: "departed", atd: { written: 3, notes: ["CZLCL00000005 is in another Master Job: its actual departure comes from there."] } });
  });

  it("writes nothing but the stage when no day is given", async () => {
    expect(await departure.setStage(FROM, "departed", false, undefined, USER)).toEqual({ id: FROM, stage: "departed" });
    expect(masterJobs.update).not.toHaveBeenCalled();
    expect(shipments.update).not.toHaveBeenCalled();
  });

  it("refuses a day that is none, one still to come, or one with another stage, before the stage is touched", async () => {
    await expect(departure.setStage(FROM, "departed", false, "25.11.2026", USER)).rejects.toMatchObject({ code: "invalid_argument", message: "The actual departure is not a date." });
    await expect(departure.setStage(FROM, "departed", false, "2026-11-27", USER)).rejects.toMatchObject({ message: "The actual departure cannot be after today." });
    await expect(departure.setStage(FROM, "arrived", false, "2026-11-25", USER)).rejects.toMatchObject({ message: "The actual departure is written when the sailing is set to Departed." });
    expect(sailings.setStage).not.toHaveBeenCalled();
    expect(actualDepartureRefusal("departed", "2026-11-26", "2026-11-26")).toBeNull();
  });

  it("keeps the stage when a write is refused, and names what was not written", async () => {
    masterJobs.update.mockRejectedValue(APIError.failedPrecondition("The Master Job is locked."));
    shipments.update.mockRejectedValue(APIError.permissionDenied("Only its Person in Charge changes it."));
    const answer = await departure.setStage(FROM, "departed", false, "2026-11-25", USER);
    expect(answer.stage).toBe("departed");
    expect(answer.atd).toEqual({
      written: 1,
      notes: [
        "The actual departure was not written to the sailing's Master Job: The Master Job is locked.",
        "CZLCL00000002: the actual departure was not written - Only its Person in Charge changes it.",
        "CZLCL00000005 is in another Master Job: its actual departure comes from there.",
      ],
    });
  });

  it("does not write when the stage itself is refused", async () => {
    sailings.setStage.mockRejectedValue(APIError.failedPrecondition("2 shipments are not marked"));
    await expect(departure.setStage(FROM, "departed", false, "2026-11-25", USER)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(masterJobs.update).not.toHaveBeenCalled();
  });
});

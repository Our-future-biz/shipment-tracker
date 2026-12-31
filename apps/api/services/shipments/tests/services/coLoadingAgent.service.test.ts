import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ _internalAgentCompany: vi.fn() }));
const repo = vi.hoisted(() => ({ get: vi.fn(), comingOfServices: vi.fn(), onTheWaterOfServices: vi.fn(), agentTotals: vi.fn(async () => ({ coming: 201, onTheWater: 0 })), boxShipments: vi.fn(), boxShipmentsOf: vi.fn(), agentShipmentsOf: vi.fn(), boxPapersOf: vi.fn(async () => new Map()), shipmentsToLink: vi.fn(), sailingsOf: vi.fn(async () => []), cargoOfShipments: vi.fn() }));
const bookings = vi.hoisted(() => ({ waitingOf: vi.fn(), answeredOf: vi.fn(), homeOf: vi.fn(), refusedCounts: vi.fn(), get: vi.fn(), shipmentsToBook: vi.fn(), shipmentToBook: vi.fn(), byRequest: vi.fn(), create: vi.fn(), change: vi.fn() }));
const EMPTY = vi.hoisted(() => ({ containerType: "40' HC", capacity: null, volume: null, weight: null, fullPct: null, limitedBy: null, totals: { shipments: 0, colli: 0, weightKg: 0, volumeCbm: 0, freightTons: 0 }, missing: { weight: 0, volume: 0 }, notCounted: 0, shortShipped: 0, rows: [] }));
const fill = vi.hoisted(() => ({ fillOf: vi.fn() }));
const lanes = vi.hoisted(() => ({ list: vi.fn(), planningVolumePct: vi.fn(async () => 85) }));
vi.mock("../../services/coLoadingAgentRecord.service", () => ({ coLoadingAgentRecordService: { ofSailing: vi.fn(async () => []), weDid: vi.fn(), weChanged: vi.fn(), add: vi.fn(), hearer: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
const boxes = vi.hoisted(() => ({ detailsFor: vi.fn(async (): Promise<object | null> => null), arrivalFor: vi.fn(async (): Promise<object | null> => null), correctionsFor: vi.fn(async () => []), save: vi.fn(async () => ({ at: "2026-12-31T08:00:00.000Z" })), correct: vi.fn() }));
vi.mock("../../services/coLoadingAgentBox.service", () => ({ coLoadingAgentBoxService: boxes }));
vi.mock("../../services/coLoadingAgentLimit", () => ({ dayStart: () => new Date(0), requireUnderDaily: vi.fn(), withDailyLimit: (_of: object, _by: object, request: () => Promise<unknown>) => request() }));
vi.mock("~encore/clients", () => ({ auth }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: repo }));
vi.mock("../../repositories/coLoadingAgentBooking.repository", () => ({ coLoadingAgentBookingRepository: bookings }));
vi.mock("../../repositories/coLoadingAgentQueue.repository", () => ({ askedByAgent: async () => 3 }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Agent Wang" }));
vi.mock("../../services/coLoadingService.service", () => ({ coLoadingServiceService: lanes }));
vi.mock("../../services/coLoadingSailing.service", () => ({
  toItem: (r: object) => ({ ...r }),
  masterJobArrivalsOf: async () => new Map(),
  fillOf: fill.fillOf,
}));

import { coLoadingAgentService as service } from "../../services/coLoadingAgent.service";

// Whose sailings the agent portal answers: an agent's own by its account, never by what the request says.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MINE = "aaaaaaaa-1111-4111-8111-111111111111";
const THEIRS = "bbbbbbbb-2222-4222-8222-222222222222";
const SAILING = "cccccccc-3333-4333-8333-333333333333";
const agent = { userID: "ag1", companyID: COMPANY, role: "agent" };
const staff = { userID: "u1", companyID: COMPANY, role: "user" };
const lane = (id: string, handlingAgentId: string | null) => ({ id, name: id, serviceName: "ISHA", direction: "import", mode: "sea_lcl", inlandWeightKg: null, transitDays: null, hubDays: null, handlingAgentId });

beforeEach(() => {
  vi.clearAllMocks();
  fill.fillOf.mockReset().mockReturnValue(EMPTY);
  auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: MINE });
  lanes.list.mockResolvedValue([lane("mine", MINE), lane("theirs", THEIRS), lane("nobody", null)]);
  for (const read of [repo.comingOfServices, repo.onTheWaterOfServices, repo.agentShipmentsOf, repo.boxShipments]) read.mockResolvedValue([]);
  repo.boxShipmentsOf.mockResolvedValue(new Map());
  bookings.waitingOf.mockResolvedValue(new Map());
  bookings.answeredOf.mockResolvedValue([]);
  bookings.homeOf.mockResolvedValue({ rows: [], more: false });
  bookings.refusedCounts.mockResolvedValue(new Map());
  repo.comingOfServices.mockResolvedValue([{ id: SAILING, serviceId: "mine", vessel: "WEEK 2" }]);
});

describe("the agent portal's sailings", () => {
  it("are those of the services that name the agent's own company, whoever the request asks for", async () => {
    const answer = await service.sailings(agent, THEIRS);
    expect(answer).toMatchObject({ services: 1, coming: [{ id: SAILING, serviceLabel: "mine" }] });
    expect(repo.comingOfServices).toHaveBeenCalledWith(["mine"], COMPANY, expect.any(String), true);
    // An export box that arrived in the last 90 days stays listed, and how many there are is said beside a list cut short.
    const since = repo.onTheWaterOfServices.mock.calls[0]![2] as Date;
    expect(Math.round((Date.now() - since.getTime()) / 86_400_000)).toBe(90);
    expect(answer.totals).toEqual({ coming: 201, onTheWater: 0 });
    expect(repo.agentShipmentsOf).toHaveBeenCalledWith([SAILING], MINE, COMPANY);
    // A closed service is left out for managers too: the portal is the agent's.
    expect(lanes.list).toHaveBeenCalledWith(COMPANY, "user");
  });

  it("are none, and nothing is read, for an agent no service names", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: "dddddddd-4444-4444-8444-444444444444" });
    expect(await service.sailings(agent)).toEqual({ coming: [], onTheWater: [], totals: { coming: 0, onTheWater: 0 }, services: 0, serviceList: [], bookings: [], moreBookings: false });
    expect(repo.comingOfServices).not.toHaveBeenCalled();
    expect(bookings.homeOf).not.toHaveBeenCalled();
  });

  it("come with their services and the agent's own bookings on them all, those answered in the last 30 days", async () => {
    const at = new Date("2026-12-29T10:00:00Z");
    bookings.homeOf.mockResolvedValue({ rows: [{ id: "b", serviceId: "mine", sailingId: SAILING, vessel: "WEEK 2", voyage: "", kind: "routed", status: "refused", jobNumber: "", charges: [], decisionReason: "Full", decidedAt: at, createdAt: at, updatedAt: at }], more: true });
    const answer = await service.sailings(agent, THEIRS);
    expect(answer).toMatchObject({ serviceList: [{ id: "mine", name: "mine", direction: "import" }], bookings: [{ id: "b", sailing: "WEEK 2", status: "refused", reason: "Full" }], moreBookings: true });
    expect(bookings.homeOf).toHaveBeenCalledWith(["mine"], MINE, COMPANY, expect.any(Date));
    expect(Math.round((Date.now() - (bookings.homeOf.mock.calls[0]![3] as Date).getTime()) / 86_400_000)).toBe(30);
  });

  it("are refused to an agent's account without a company", async () => {
    auth._internalAgentCompany.mockResolvedValue({ agentCustomerId: null });
    await expect(service.sailings(agent, MINE)).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("are shown to our own people as the agent they pick, and to nobody as none", async () => {
    await service.sailings(staff, THEIRS.toUpperCase());
    expect(repo.comingOfServices).toHaveBeenCalledWith(["theirs"], COMPANY, expect.any(String), true);
    expect(auth._internalAgentCompany).not.toHaveBeenCalled();
    for (const asked of [undefined, "", "abc"]) await expect(service.sailings(staff, asked)).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("one sailing of the agent portal", () => {
  it("is not found on a service that does not name the agent, whoever the request asks for", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "theirs" });
    await expect(service.sailing(SAILING, agent, THEIRS)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    repo.get.mockResolvedValue(null);
    await expect(service.sailing(SAILING, agent)).rejects.toMatchObject({ code: "not_found", message: "Sailing not found" });
    await expect(service.sailing("abc", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.boxShipments).not.toHaveBeenCalled();
  });

  it("is answered with its box on a service that does", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", vessel: "WEEK 2" });
    expect(await service.sailing(SAILING, agent)).toMatchObject({ sailing: { id: SAILING }, box: { own: [], others: [], bookings: [] } });
    expect(repo.get).toHaveBeenCalledWith(SAILING, COMPANY);
  });

  it("brings our answers to the agent's own bookings, and counts the refused ones", async () => {
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", vessel: "WEEK 2" });
    const at = new Date("2026-12-29T10:00:00Z");
    bookings.answeredOf.mockResolvedValue([{ id: "b", kind: "routed", status: "refused", sailingId: SAILING, jobNumber: "", charges: [], decisionReason: "Full", decidedAt: at, updatedAt: at }]);
    expect(await service.sailing(SAILING, agent, THEIRS)).toMatchObject({ sailing: { ownRefused: 1 }, answered: [{ id: "b", status: "refused", reason: "Full" }] });
    expect(bookings.answeredOf).toHaveBeenCalledWith(SAILING, MINE, COMPANY);
    bookings.refusedCounts.mockResolvedValue(new Map([[SAILING, 2]]));
    expect((await service.sailings(agent, THEIRS)).coming[0]).toMatchObject({ ownRefused: 2 });
    expect(bookings.refusedCounts).toHaveBeenCalledWith([SAILING], MINE, COMPANY);
  });
});

describe("the agent's bookings", () => {
  const SHIPMENT = "eeeeeeee-5555-4555-8555-555555555555";
  const input = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 1, weightKg: 100, volumeCbm: 1, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [] };
  const named = { id: SHIPMENT, jobNumber: "CZ1", status: "Booked", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", tradeDirection: "Export" };
  const own = { id: SHIPMENT, shipper: "Real Shipper", consignee: "Real Consignee", cargoDescription: "" };
  const REQUEST = "99999999-7777-4777-8777-777777777777";
  type Judge = (sailing: { stage: string; departureDate: string | null }, waiting: number, service: { closedAt: Date | null; handlingAgentId: string | null } | undefined, sum: { weightKg: number; volumeCbm: number }) => void;
  const NONE = { weightKg: 0, volumeCbm: 0 };
  /** The service as it is under the lock: open, and still the agent's. */
  const LANE = { closedAt: null, handlingAgentId: MINE };
  const booking = { id: "ffffffff-6666-4666-8666-666666666666", companyId: COMPANY, sailingId: SAILING, kind: "nominated", shipmentId: null };
  beforeEach(() => {
    // Export services: on an import one the agent fills the boxes itself.
    lanes.list.mockResolvedValue([lane("mine", MINE), lane("theirs", THEIRS)].map((l) => ({ ...l, direction: "export" })));
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", stage: "open" });
    repo.shipmentsToLink.mockResolvedValue([named]);
    bookings.shipmentsToBook.mockResolvedValue({ shipments: [own], more: false });
    bookings.shipmentToBook.mockResolvedValue(own);
    bookings.byRequest.mockResolvedValue(null);
    bookings.create.mockImplementation(async (_v: unknown, _c: string, _by: unknown, judge: Judge) => (judge({ stage: "open", departureDate: null }, 0, LANE, NONE), { id: "new" }));
    bookings.get.mockResolvedValue(booking);
    bookings.change.mockResolvedValue(booking);
  });

  it("are the agent's own act: our people are refused every one of them", async () => {
    for (const call of [() => service.book(SAILING, "nominated", null, input, staff), () => service.changeBooking(booking.id, input, "x", staff), () => service.withdrawBooking(booking.id, "x", staff), () => service.shipmentsToBook(SAILING, staff)])
      await expect(call()).rejects.toMatchObject({ code: "permission_denied" });
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("are not made on an import service, whose boxes the agent fills from its queue; one made before is still changed", async () => {
    lanes.list.mockResolvedValue([lane("mine", MINE)]);
    for (const call of [() => service.book(SAILING, "nominated", null, input, agent), () => service.shipmentsToBook(SAILING, agent)]) await expect(call()).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("Your shipments") });
    expect(bookings.create).not.toHaveBeenCalled();
    await expect(service.changeBooking(booking.id, input, "x", agent)).resolves.toBeUndefined();
  });

  it("are kept for the account's company, on a sailing of its service only", async () => {
    await expect(service.book(SAILING, "nominated", null, input, agent)).resolves.toEqual({ id: "new" });
    expect(bookings.create).toHaveBeenCalledWith(expect.objectContaining({ sailingId: SAILING, agentCustomerId: MINE, shipmentId: null }), COMPANY, { id: "ag1", name: "Agent Wang" }, expect.any(Function), expect.any(Date));
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "theirs", stage: "open" });
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.changeBooking(booking.id, input, "x", agent)).rejects.toMatchObject({ code: "not_found" });
    expect(bookings.change).not.toHaveBeenCalled();
  });

  it("take the parties of the shipment named, and only a shipment offered to the agent", async () => {
    await service.book(SAILING, "nominated", SHIPMENT, input, agent);
    expect(bookings.create.mock.calls[0]![0]).toMatchObject({ shipmentId: SHIPMENT, jobNumber: "CZ1", fields: { shipper: "Real Shipper", consignee: "Real Consignee" } });
    // Asked for by its id, never looked for in the list, which stops at the newest.
    expect(bookings.shipmentToBook).toHaveBeenCalledWith(SHIPMENT, MINE, COMPANY);
    expect(bookings.shipmentsToBook).not.toHaveBeenCalled();
    bookings.shipmentToBook.mockResolvedValue(null);
    await expect(service.book(SAILING, "nominated", SHIPMENT, input, agent)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.book(SAILING, "routed", SHIPMENT, input, agent)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.book(SAILING, "gift", null, input, agent)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("offer only the shipments the sailing's service takes", async () => {
    repo.cargoOfShipments.mockResolvedValue(new Map([[SHIPMENT, { pcs: "4", totalWeightTons: "1.2", totalVolumeCbm: "5.5", cargoDimensions: [], containers: [], dangerous: "Yes", freightMode: "Sea Freight" }]]));
    expect(await service.shipmentsToBook(SAILING, agent)).toEqual({ data: [{ id: SHIPMENT, jobNumber: "CZ1", shipper: "Real Shipper", consignee: "Real Consignee", cargoDescription: "", colli: 4, weightKg: 1200, volumeCbm: 5.5, dangerous: true }], more: false });
    expect(bookings.shipmentsToBook).toHaveBeenCalledWith(MINE, COMPANY, expect.objectContaining({ serviceName: "ISHA", mode: "sea_lcl", direction: "export" }));
    repo.shipmentsToLink.mockResolvedValue([{ ...named, serviceName: "Other lane" }]);
    bookings.shipmentsToBook.mockResolvedValue({ shipments: [own], more: true });
    // Older ones left out are said, also when none of the read ones can be booked.
    expect(await service.shipmentsToBook(SAILING, agent)).toEqual({ data: [], more: true });
  });

  it("are refused on a sailing closed meanwhile, and past the most that wait", async () => {
    const judged = (stage: string, n: number, departureDate: string | null = null) => bookings.create.mockImplementationOnce(async (_v: unknown, _c: string, _by: unknown, judge: Judge) => (judge({ stage, departureDate }, n, LANE, NONE), { id: "new" }));
    judged("closed", 0);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/closed for cargo/) });
    judged("open", 0, "2020-01-01");
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/departure date .* has passed/) });
    judged("open", 100);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("fill the box over the planned limit and never over what it holds, counted with what waits", async () => {
    const holds = (volume: number, weight: number) => fill.fillOf.mockReturnValue({ ...EMPTY, volume: { used: volume, max: 76 }, weight: { used: weight, max: 26_000 } });
    holds(75, 0);
    await expect(service.book(SAILING, "nominated", null, input, agent)).resolves.toEqual({ id: "new" });
    holds(75.5, 0);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/76\.5 of at most 76 cbm.*Nothing was booked/) });
    holds(0, 25_950);
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ message: expect.stringMatching(/kg/) });
    // Another agent's send took room after the box was measured.
    holds(0, 0);
    bookings.create.mockImplementationOnce(async (_v: unknown, _c: string, _by: unknown, judge: Judge) => (judge({ stage: "open", departureDate: null }, 1, LANE, { weightKg: 10, volumeCbm: 1 }), { id: "new" }));
    await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "aborted" });
  });

  it("are changed within the box too, and always down in one overfull already", async () => {
    type Change = (sailing: { stage: string; departureDate: string | null }, sum: typeof NONE) => void;
    bookings.get.mockResolvedValue({ ...booking, weightKg: "100", volumeCbm: "2" });
    bookings.change.mockImplementation(async (...of: unknown[]) => ((of[5] as Change)({ stage: "open", departureDate: null }, NONE), booking));
    const change = (volumeCbm: number) => service.changeBooking(booking.id, { ...input, volumeCbm }, "x", agent);
    fill.fillOf.mockReturnValue({ ...EMPTY, volume: { used: 80, max: 76 }, weight: null });
    await expect(change(1)).resolves.toBeUndefined();
    await expect(change(2)).resolves.toBeUndefined();
    await expect(change(3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Nothing was saved/) });
  });

  it("are not found once the service was closed or given to another agent under the form", async () => {
    for (const now of [{ ...LANE, closedAt: new Date() }, { ...LANE, handlingAgentId: THEIRS }, undefined]) {
      bookings.create.mockImplementationOnce(async (_v: unknown, _c: string, _by: unknown, judge: Judge) => (judge({ stage: "open", departureDate: null }, 0, now, NONE), { id: "new" }));
      await expect(service.book(SAILING, "nominated", null, input, agent)).rejects.toMatchObject({ code: "not_found" });
    }
  });

  it("are made once for one opened form: the second send gets the booking of the first", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "waiting", shipmentId: null, weightKg: "100.0", volumeCbm: "1.000" };
    await service.book(SAILING, "nominated", null, input, agent, REQUEST);
    expect(bookings.create.mock.calls[0]![0]).toMatchObject({ requestId: REQUEST });
    bookings.create.mockClear();
    bookings.byRequest.mockResolvedValue(sent);
    expect(await service.book(SAILING, "nominated", null, input, agent, REQUEST)).toEqual({ id: "first" });
    expect(bookings.byRequest).toHaveBeenCalledWith(REQUEST, MINE, COMPANY);
    // One of our shipments is booked by the first send, so it is not offered any more: still the same answer.
    bookings.byRequest.mockResolvedValue({ ...sent, shipmentId: SHIPMENT, shipper: "Real Shipper", consignee: "Real Consignee" });
    bookings.shipmentToBook.mockResolvedValue(null);
    expect(await service.book(SAILING, "nominated", SHIPMENT, input, agent, REQUEST)).toEqual({ id: "first" });
    // Accepted before the second send: it names the shipment it became.
    bookings.byRequest.mockResolvedValue({ ...sent, status: "accepted", shipmentId: SHIPMENT });
    expect(await service.book(SAILING, "nominated", null, input, agent, REQUEST)).toEqual({ id: "first" });
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("say that a form changed after its lost answer was not saved, and refuse a request id that is none", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "waiting", shipmentId: null, weightKg: "100.0", volumeCbm: "1.000" };
    bookings.byRequest.mockResolvedValue(sent);
    for (const [kind, shipmentId, now] of [["nominated", null, { ...input, colli: 2 }], ["nominated", null, { ...input, consignee: "Other" }], ["nominated", SHIPMENT, input]] as const)
      await expect(service.book(SAILING, kind, shipmentId, now, agent, REQUEST)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("was sent already") });
    await expect(service.book(SAILING, "nominated", null, input, agent, "abc")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("are not taken for booked once the first send's was withdrawn or refused, or was for another sailing", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "waiting", shipmentId: null, weightKg: "100.0", volumeCbm: "1.000" };
    for (const [over, words] of [[{ status: "withdrawn" }, "withdrawn since"], [{ status: "refused" }, "refused since"], [{ sailingId: "other" }, "another sailing"]] as const) {
      bookings.byRequest.mockResolvedValue({ ...sent, ...over });
      await expect(service.book(SAILING, "nominated", null, input, agent, REQUEST)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(words) });
    }
    expect(bookings.create).not.toHaveBeenCalled();
  });

  it("judge the first send's booking the same when it was still being written as the second was read", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "waiting", shipmentId: null, weightKg: "100.0", volumeCbm: "1.000" };
    bookings.byRequest.mockResolvedValue(null);
    bookings.create.mockResolvedValueOnce({ earlier: sent });
    expect(await service.book(SAILING, "nominated", null, input, agent, REQUEST)).toEqual({ id: "first" });
    bookings.create.mockResolvedValueOnce({ earlier: { ...sent, colli: 9 } });
    await expect(service.book(SAILING, "nominated", null, input, agent, REQUEST)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("was sent already") });
  });

  // Two sends at once: neither was there when the second asked, and the first has taken the shipment since.
  it("get the first send's booking when it took the shipment while the second was read", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "waiting", shipmentId: SHIPMENT, weightKg: "100.0", volumeCbm: "1.000" };
    bookings.byRequest.mockReset().mockResolvedValueOnce(null).mockResolvedValue(sent);
    bookings.shipmentToBook.mockResolvedValue(null);
    expect(await service.book(SAILING, "nominated", SHIPMENT, input, agent, REQUEST)).toEqual({ id: "first" });
    expect(bookings.create).not.toHaveBeenCalled();
    // Taken by another form's booking, or sent by an older page: refused as before.
    bookings.byRequest.mockReset().mockResolvedValue(null);
    await expect(service.book(SAILING, "nominated", SHIPMENT, input, agent, REQUEST)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.book(SAILING, "nominated", SHIPMENT, input, agent)).rejects.toMatchObject({ code: "not_found" });
  });

  it("ask for a change of one accepted meanwhile: the form itself changes it no more", async () => {
    const sent = { ...input, id: "first", sailingId: SAILING, kind: "nominated", status: "accepted", shipmentId: SHIPMENT, weightKg: "100.0", volumeCbm: "1.000" };
    bookings.byRequest.mockResolvedValue(sent);
    await expect(service.book(SAILING, "nominated", null, { ...input, colli: 2 }, agent, REQUEST)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("has been accepted: close this form and ask for the change on the booking") });
  });

  it("say why a change or a withdrawal was not made", async () => {
    for (const [outcome, code] of [["decided", "failed_precondition"], ["changed", "aborted"], ["gone", "not_found"]] as const) {
      bookings.change.mockResolvedValueOnce(outcome);
      await expect(service.withdrawBooking(booking.id, "x", agent)).rejects.toMatchObject({ code });
    }
  });
});

describe("the box's data for the agent (Council Outlay 18, step 6)", () => {
  const row = (id: string, dangerous = false) => ({ shipmentId: id, jobNumber: `J-${id}`, customer: "Our customer", counted: true, loadState: "booked", colli: 2, weightKg: 100, volumeCbm: 1, freightTons: 1, dangerous, adr: dangerous ? ["UN1263"] : [], missing: [] });
  const papers = new Map([["s1", { shipper: "Kovo", consignee: "Wuhan Trade", houseBolNumber: "HBL9" }]]);
  const read = async (direction: string, stage: string, agentManifest = true) => {
    lanes.list.mockResolvedValue([{ ...lane("mine", MINE), direction, agentManifest }]);
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", stage, containerCount: 1 });
    repo.boxPapersOf.mockResolvedValue(papers);
    fill.fillOf.mockReturnValue({ ...EMPTY, rows: [row("s1", true)] });
    return (await service.sailing(SAILING, agent)).box.others[0]!;
  };

  it("names other cargo by its papers on an export box closed for cargo, never our customer or job number", async () => {
    const other = await read("export", "closed");
    expect(other.named).toEqual({ houseBolNumber: "HBL9", shipper: "Kovo", consignee: "Wuhan Trade", dangerous: true, adr: ["UN1263"] });
    expect(JSON.stringify(other)).not.toMatch(/Our customer|J-s1/);
  });

  it("gives figures only while the box is open, on an import service, and where a manager turned it off", async () => {
    for (const [direction, stage, on] of [["export", "open", true], ["import", "closed", true], ["export", "closed", false]] as const) {
      expect((await read(direction, stage, on)).named).toBeUndefined();
      expect(repo.boxPapersOf).not.toHaveBeenCalled();
    }
  });

  it("lets the agent write the details and corrections of its own import box only", async () => {
    const details = { masterBolNumber: "", bookingNumber: "", stuffingDate: null, containers: [] };
    lanes.list.mockResolvedValue([lane("mine", MINE), lane("theirs", THEIRS), { ...lane("out", MINE), direction: "export" }]);
    repo.get.mockResolvedValue({ id: SAILING, serviceId: "mine", stage: "closed" });
    await service.saveBoxDetails(SAILING, details, null, agent);
    expect(boxes.save).toHaveBeenCalledWith(expect.objectContaining({ id: SAILING }), expect.objectContaining({ id: "mine" }), MINE, details, null, agent);
    for (const serviceId of ["theirs", "out"]) {
      repo.get.mockResolvedValue({ id: SAILING, serviceId, stage: "departed" });
      await expect(service.saveBoxDetails(SAILING, details, null, agent)).rejects.toThrow("Sailing not found");
      await expect(service.sendCorrection(SAILING, "seal", "x", agent)).rejects.toThrow("Sailing not found");
    }
    await expect(service.saveBoxDetails(SAILING, details, null, staff)).rejects.toThrow();
    expect(boxes.save).toHaveBeenCalledTimes(1);
    expect(boxes.correct).not.toHaveBeenCalled();
  });
});

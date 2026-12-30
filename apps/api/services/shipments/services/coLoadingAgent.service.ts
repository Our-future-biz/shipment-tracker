import { APIError } from "encore.dev/api";
import { auth } from "~encore/clients";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { AgentAnsweredBooking, AgentBookingInput, AgentBox, AgentSailing, AgentSailings, AgentShipmentToBook } from "../interfaces/interfaces";
import { boxFigures } from "../lib/boxUtilization";
import { agentAnswered, agentBooking, agentBox, agentOrder, agentSailing, type OwnShipments } from "../lib/coLoadingAgent";
import { bookingClosed, checkBooking, isBookingKind, notCountedWhy, WAITING_MAX, type BookingFields, type BookingKind } from "../lib/coLoadingBooking";
import { linkRefusal } from "../lib/coLoadingSailing";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBookingRepository as bookingRepo, type WaitingBooking } from "../repositories/coLoadingAgentBooking.repository";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { fillOf, masterJobArrivalsOf, toItem } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { inBox } from "./coLoadingWaiting";

interface Caller {
  userID: string;
  companyID: string;
  role: string;
}

/** The waiting bookings that take room in the sailing's box, and the agent's own - those whose shipment is in this box stand among its shipments. */
function bookingsOf(sailing: CoLoadingSailingRecord, waiting: readonly WaitingBooking[], agentCustomerId: string) {
  return {
    inside: waiting.filter((b) => notCountedWhy(sailing, b) === null).map(inBox),
    mine: waiting.filter((b) => b.agentCustomerId === agentCustomerId && b.onSailingId !== sailing.id),
  };
}

// The agent portal (owner's request, 29 Dec 2026): the sailings of the open services that name a company as their
// handling agent, worked out by the same code as our own pages and answered by lib/coLoadingAgent, and the cargo
// the agent books on them (lib/coLoadingBooking). Our own people read the portal as an agent; only the agent books.
class CoLoadingAgentService {
  /**
   * The company whose portal is read. An agent's account: its own, from the account - what the request asks for
   * (`asked`) is not looked at. Our own people, who may look at the portal as any agent: the one asked for.
   */
  private async agentOf(caller: Caller, asked: string | undefined): Promise<string> {
    if (caller.role === AGENT_ROLE) {
      const { agentCustomerId } = await auth._internalAgentCompany();
      if (!agentCustomerId) throw APIError.permissionDenied("This account has no agent's company");
      return agentCustomerId;
    }
    if (!asked || !isUuid(asked)) throw APIError.invalidArgument("Say which handling agent's portal to show");
    return asked.toLowerCase();
  }

  /** The open services that name the company; a closed one is gone from the portal, as its tile is for users. */
  private async servicesOf(agentCustomerId: string, companyId: string) {
    return (await coLoadingServiceService.list(companyId, "user")).filter((s) => s.handlingAgentId === agentCustomerId);
  }

  private async ownOf(sailingIds: string[], agentCustomerId: string, companyId: string): Promise<Map<string, OwnShipments>> {
    const bySailing = new Map<string, Map<string, { shipper: string; consignee: string; houseBolNumber: string }>>();
    for (const { sailingId, shipmentId, shipper, consignee, houseBolNumber } of await repo.agentShipmentsOf(sailingIds, agentCustomerId, companyId))
      bySailing.set(sailingId, (bySailing.get(sailingId) ?? new Map()).set(shipmentId, { shipper, consignee, houseBolNumber }));
    return bySailing;
  }

  /** What of Co-Loading rests on this company as a handling agent, asked before it is deleted (Customers). */
  async agentUseOf(customerId: string, companyId: string): Promise<{ services: number; bookings: number }> {
    return isUuid(customerId) ? bookingRepo.agentUseOf(customerId.toLowerCase(), companyId) : { services: 0, bookings: 0 };
  }

  /** The agent's sailings still to come and those on the water, as the board lists them. */
  async sailings(caller: Caller, asked?: string): Promise<AgentSailings> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const services = await this.servicesOf(agent, companyId);
    if (services.length === 0) return { coming: [], onTheWater: [], services: 0 };
    const ids = services.map((s) => s.id);
    const serviceOf = (r: CoLoadingSailingRecord) => services.find((s) => s.id === r.serviceId);
    const [coming, water, planningPct] = await Promise.all([repo.comingOfServices(ids, companyId, businessDay(new Date()), true), repo.onTheWaterOfServices(ids, companyId), coLoadingServiceService.planningVolumePct(companyId)]);
    const all = [...coming, ...water];
    const sailingIds = all.map((r) => r.id);
    const [cargo, own, arrivals, waiting, refused] = await Promise.all([repo.boxShipmentsOf(sailingIds, companyId), this.ownOf(sailingIds, agent, companyId), masterJobArrivalsOf(all, serviceOf, companyId), bookingRepo.waitingOf(sailingIds, companyId), bookingRepo.refusedCounts(sailingIds, agent, companyId)]);
    const row = (r: CoLoadingSailingRecord): AgentSailing[] => {
      const service = serviceOf(r);
      if (!service) return [];
      const { inside, mine } = bookingsOf(r, waiting.get(r.id) ?? [], agent);
      return [agentSailing({ ...toItem(r, service), ...arrivals.get(r.id) }, service, fillOf(r, service, planningPct, cargo.get(r.id) ?? [], inside), own.get(r.id) ?? new Map(), mine.length, refused.get(r.id) ?? 0)];
    };
    return { coming: coming.flatMap(row).sort(agentOrder), onTheWater: water.flatMap(row), services: services.length };
  }

  /** One sailing with its box, and our answers to the agent's bookings on it. One of a service that does not name the agent is not found, as one that does not exist. */
  async sailing(id: string, caller: Caller, asked?: string): Promise<{ sailing: AgentSailing; box: AgentBox; answered: AgentAnsweredBooking[] }> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const { row, service } = await this.found(id, agent, companyId);
    const [planningPct, cargo, own, arrivals, waiting, decided] = await Promise.all([
      coLoadingServiceService.planningVolumePct(companyId),
      repo.boxShipments(row.id, companyId),
      this.ownOf([row.id], agent, companyId),
      masterJobArrivalsOf([row], () => service, companyId),
      bookingRepo.waitingOf([row.id], companyId),
      bookingRepo.answeredOf(row.id, agent, companyId),
    ]);
    const booked = bookingsOf(row, waiting.get(row.id) ?? [], agent);
    const box = fillOf(row, service, planningPct, cargo, booked.inside);
    const mine: OwnShipments = own.get(row.id) ?? new Map();
    const bookings = booked.mine.map((b) => agentBooking(b, notCountedWhy(row, b) ?? ""));
    const answered = decided.map(agentAnswered);
    const refused = answered.filter((b) => b.status === "refused").length;
    return { sailing: agentSailing({ ...toItem(row, service), ...arrivals.get(row.id) }, service, box, mine, bookings.length, refused), box: agentBox(box, mine, bookings), answered };
  }

  private async found(id: string, agentCustomerId: string, companyId: string) {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    const service = row ? (await this.servicesOf(agentCustomerId, companyId)).find((s) => s.id === row.serviceId) : undefined;
    if (!row || !service) throw APIError.notFound("Sailing not found");
    return { row, service };
  }

  /** Booking is the agent's own act: our people link shipments on the sailing itself. */
  private async bookingAgent(caller: Caller): Promise<string> {
    if (caller.role !== AGENT_ROLE) throw APIError.permissionDenied("Only the handling agent books cargo here. Link shipments on the sailing's Linked shipments.");
    return this.agentOf(caller, undefined);
  }

  /** Of these shipments, those the sailing's service takes: what linking them would refuse is not offered, nor booked. */
  private async refusalsOf(shipmentIds: string[], sailingId: string, service: { serviceName: string; mode: string; direction: string }, companyId: string): Promise<Map<string, { jobNumber: string; refusal: string | null }>> {
    const [shipments, on] = await Promise.all([repo.shipmentsToLink(shipmentIds, companyId), repo.sailingsOf(shipmentIds, companyId)]);
    const onSailing = new Map(on.map((l) => [l.shipmentId, { id: l.sailingId, name: "another sailing" }]));
    return new Map(shipments.map((s) => [s.id, { jobNumber: s.jobNumber, refusal: linkRefusal({ ...s, onSailing: onSailing.get(s.id) ?? null }, service.serviceName, sailingId, service.mode, service.direction) }]));
  }

  /** Our shipments that name the agent and may be booked on this sailing as nominated cargo, with the cargo they have. */
  async shipmentsToBook(id: string, caller: Caller): Promise<AgentShipmentToBook[]> {
    const { companyID: companyId } = caller;
    const agent = await this.bookingAgent(caller);
    const { row, service } = await this.found(id, agent, companyId);
    const shipments = await bookingRepo.shipmentsToBook(agent, companyId);
    const ids = shipments.map((s) => s.id);
    const [judged, cargo] = await Promise.all([this.refusalsOf(ids, row.id, service, companyId), repo.cargoOfShipments(ids, companyId)]);
    return shipments.flatMap((s): AgentShipmentToBook[] => {
      const [verdict, own] = [judged.get(s.id), cargo.get(s.id)];
      if (!verdict || verdict.refusal || !own) return [];
      const { colli, weightKg, volumeCbm } = boxFigures(own);
      return [{ id: s.id, jobNumber: verdict.jobNumber, shipper: s.shipper, consignee: s.consignee, cargoDescription: s.cargoDescription, colli, weightKg, volumeCbm, dangerous: own.dangerous.trim().toLowerCase() === "yes" }];
    });
  }

  /** Books cargo on a sailing: it takes its room in the box at once and waits for our people. */
  async book(id: string, kind: string, shipmentId: string | null, input: AgentBookingInput, caller: Caller): Promise<{ id: string }> {
    const { companyID: companyId } = caller;
    const agent = await this.bookingAgent(caller);
    const { row, service } = await this.found(id, agent, companyId);
    if (!isBookingKind(kind)) throw APIError.invalidArgument("A shipment is either Nominated or Routed.");
    if (shipmentId && kind !== "nominated") throw APIError.invalidArgument("Only a nominated booking names one of our shipments.");
    let fields = this.checked(kind, input, !!shipmentId);
    let jobNumber = "";
    if (shipmentId) {
      // One not the agent's own is not found, whatever it is: nothing is told about it.
      const named = (await bookingRepo.shipmentsToBook(agent, companyId)).find((s) => s.id === shipmentId.toLowerCase());
      if (!named) throw APIError.notFound("This shipment cannot be booked: it is booked or on a sailing already, or it no longer names your company.");
      const verdict = (await this.refusalsOf([named.id], row.id, service, companyId)).get(named.id);
      if (!verdict || verdict.refusal) throw APIError.failedPrecondition(verdict?.refusal ?? "This shipment cannot be booked.");
      jobNumber = verdict.jobNumber;
      // Its parties are the shipment's own, not what was typed.
      fields = { ...fields, shipper: named.shipper, consignee: named.consignee };
    }
    const outcome = await bookingRepo.create({ sailingId: row.id, agentCustomerId: agent, kind, shipmentId: shipmentId?.toLowerCase() ?? null, jobNumber, fields }, companyId, await this.by(caller), (sailing, waiting) => {
      this.requireOpen(sailing.stage);
      if (waiting >= WAITING_MAX) throw APIError.failedPrecondition(`You have ${waiting} bookings waiting on this sailing: no more can be added until some are accepted.`);
    });
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "taken") throw APIError.alreadyExists("This shipment is booked already.");
    return { id: outcome.id };
  }

  /** Changes a booking that still waits, while the sailing is open. Its kind and the shipment it names stay. */
  async changeBooking(id: string, input: AgentBookingInput, expected: string, caller: Caller): Promise<void> {
    const { booking, jobNumber } = await this.ownBooking(id, caller);
    const fields = this.checked(booking.kind as BookingKind, input, !!booking.shipmentId);
    const named = booking.shipmentId ? { shipper: booking.shipper, consignee: booking.consignee } : {};
    this.settled(await bookingRepo.change(booking, { ...fields, ...named }, expected, jobNumber, await this.by(caller), (sailing) => this.requireOpen(sailing.stage)));
  }

  /** Withdraws a booking that still waits; also once the sailing is closed for cargo, so that cargo not coming frees its room. */
  async withdrawBooking(id: string, expected: string, caller: Caller): Promise<void> {
    const { booking, jobNumber } = await this.ownBooking(id, caller);
    this.settled(await bookingRepo.change(booking, null, expected, jobNumber, await this.by(caller), () => undefined));
  }

  private async ownBooking(id: string, caller: Caller) {
    const agent = await this.bookingAgent(caller);
    const booking = isUuid(id) ? await bookingRepo.get(id, agent, caller.companyID) : null;
    if (!booking) throw APIError.notFound("Booking not found");
    // Of a sailing the agent still sees: not once another agent handles the service.
    await this.found(booking.sailingId, agent, caller.companyID);
    const jobNumber = booking.shipmentId ? ((await repo.shipmentsToLink([booking.shipmentId], caller.companyID))[0]?.jobNumber ?? "") : "";
    return { booking, jobNumber };
  }

  private checked(kind: BookingKind, input: AgentBookingInput, named: boolean): BookingFields {
    const result = checkBooking(kind, input, named);
    if ("error" in result) throw APIError.invalidArgument(result.error);
    return result.fields;
  }

  private requireOpen(stage: string): void {
    const closed = bookingClosed(stage);
    if (closed) throw APIError.failedPrecondition(closed);
  }

  private async by({ userID }: Caller) {
    return { id: userID, name: await userNameOf(userID) };
  }

  private settled(outcome: Awaited<ReturnType<typeof bookingRepo.change>>): void {
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "decided") throw APIError.failedPrecondition("This booking no longer waits: it was accepted, refused or withdrawn meanwhile.");
    if (outcome === "changed") throw APIError.aborted("This booking was changed meanwhile, so nothing was saved: open it again to see it as it is now.");
  }
}

export const coLoadingAgentService = new CoLoadingAgentService();

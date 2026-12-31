import { isDeepStrictEqual } from "node:util";
import { APIError } from "encore.dev/api";
import { auth } from "~encore/clients";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import type { AgentAnsweredBooking, AgentArrival, AgentBookingInput, AgentBox, AgentBoxCorrection, AgentBoxDetails, AgentBoxDetailsShown, AgentRecordLine, AgentSailing, AgentSailings, AgentShipmentToBook } from "../interfaces/interfaces";
import { boxFigures } from "../lib/boxUtilization";
import { agentAnswered, agentBooking, agentBox, agentHomeBooking, agentOrder, agentSailing, wholeBoxShown, type OwnShipments } from "../lib/coLoadingAgent";
import { NO_MORE, bookingClosed, cargoWords, checkBooking, isBookingKind, notCountedWhy, WAITING_MAX, type BookingFields, type BookingKind } from "../lib/coLoadingBooking";
import { agentRunsBoxes, overRealBox, REFUSED_SHOWN_DAYS } from "../lib/coLoadingAgentQueue";
import { linkRefusal } from "../lib/coLoadingSailing";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBookingRepository as bookingRepo, type WaitingBooking, type WaitingSum } from "../repositories/coLoadingAgentBooking.repository";
import { askedByAgent } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentBookingRecord } from "../schemas/coLoadingAgentBooking.schema";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { fillOf, masterJobArrivalsOf, toItem } from "./coLoadingSailing.service";
import { dayStart, requireUnderDaily, withDailyLimit } from "./coLoadingAgentLimit";
import { coLoadingAgentBoxService as boxes } from "./coLoadingAgentBox.service";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { inBox } from "./coLoadingWaiting";

/** How long a box that has arrived stays on its agent's list: an export one is unpacked there, an import one was sent from there (Council Outlay 18, D3, B8). */
const ARRIVED_SHOWN_DAYS = 90;
const today = () => businessDay(new Date());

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
  async agentOf(caller: Caller, asked: string | undefined): Promise<string> {
    if (caller.role === AGENT_ROLE) {
      const { agentCustomerId } = await auth._internalAgentCompany();
      if (!agentCustomerId) throw APIError.permissionDenied("This account has no agent's company");
      return agentCustomerId;
    }
    if (!asked || !isUuid(asked)) throw APIError.invalidArgument("Say which handling agent's portal to show");
    return asked.toLowerCase();
  }

  /** The open services that name the company; a closed one is gone from the portal, as its tile is for users. */
  async servicesOf(agentCustomerId: string, companyId: string) {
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
    if (!isUuid(customerId)) return { services: 0, bookings: 0 };
    const id = customerId.toLowerCase();
    const [use, asked] = await Promise.all([bookingRepo.agentUseOf(id, companyId), askedByAgent(id, companyId)]);
    return { services: use.services, bookings: use.bookings + asked };
  }

  /** The agent's sailings still to come and those on the water, as the board lists them, and its bookings on them all. */
  async sailings(caller: Caller, asked?: string): Promise<AgentSailings> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const services = await this.servicesOf(agent, companyId);
    if (services.length === 0) return { coming: [], onTheWater: [], totals: { coming: 0, onTheWater: 0 }, services: 0, serviceList: [], bookings: [], moreBookings: false };
    const ids = services.map((s) => s.id);
    const serviceOf = (r: CoLoadingSailingRecord) => services.find((s) => s.id === r.serviceId);
    const [day, arrivedSince] = [today(), new Date(Date.now() - ARRIVED_SHOWN_DAYS * 86_400_000)];
    const [coming, water, totals, booked, planningPct] = await Promise.all([
      repo.comingOfServices(ids, companyId, day, true),
      repo.onTheWaterOfServices(ids, companyId, arrivedSince),
      repo.agentTotals(ids, companyId, day, arrivedSince),
      bookingRepo.homeOf(ids, agent, companyId, new Date(Date.now() - REFUSED_SHOWN_DAYS * 86_400_000)),
      coLoadingServiceService.planningVolumePct(companyId),
    ]);
    const all = [...coming, ...water];
    const sailingIds = all.map((r) => r.id);
    const [cargo, own, arrivals, waiting, refused] = await Promise.all([repo.boxShipmentsOf(sailingIds, companyId), this.ownOf(sailingIds, agent, companyId), masterJobArrivalsOf(all, serviceOf, companyId), bookingRepo.waitingOf(sailingIds, companyId), bookingRepo.refusedCounts(sailingIds, agent, companyId)]);
    const row = (r: CoLoadingSailingRecord): AgentSailing[] => {
      const service = serviceOf(r);
      if (!service) return [];
      const { inside, mine } = bookingsOf(r, waiting.get(r.id) ?? [], agent);
      return [agentSailing({ ...toItem(r, service), ...arrivals.get(r.id) }, service, fillOf(r, service, planningPct, cargo.get(r.id) ?? [], inside), own.get(r.id) ?? new Map(), mine.length, refused.get(r.id) ?? 0)];
    };
    return {
      coming: coming.flatMap(row).sort(agentOrder(day)),
      onTheWater: water.flatMap(row),
      totals,
      services: services.length,
      serviceList: services.map((s) => ({ id: s.id, name: s.name, direction: s.direction, origin: s.origin, destination: s.destination })),
      bookings: booked.rows.map(agentHomeBooking),
      moreBookings: booked.more,
    };
  }

  /** One sailing with its box, and our answers to the agent's bookings on it. One of a service that does not name the agent is not found, as one that does not exist. */
  async sailing(id: string, caller: Caller, asked?: string): Promise<{ sailing: AgentSailing; box: AgentBox; answered: AgentAnsweredBooking[]; record: AgentRecordLine[]; details: AgentBoxDetailsShown | null; arrival: AgentArrival | null; corrections: AgentBoxCorrection[] }> {
    const { companyID: companyId } = caller;
    const agent = await this.agentOf(caller, asked);
    const { row, service } = await this.found(id, agent, companyId);
    const [planningPct, cargo, own, arrivals, waiting, decided, record, papers, details, arrival, corrections] = await Promise.all([
      coLoadingServiceService.planningVolumePct(companyId),
      repo.boxShipments(row.id, companyId),
      this.ownOf([row.id], agent, companyId),
      masterJobArrivalsOf([row], () => service, companyId),
      bookingRepo.waitingOf([row.id], companyId),
      bookingRepo.answeredOf(row.id, agent, companyId),
      coLoadingAgentRecordService.ofSailing(row.id, companyId, agent),
      wholeBoxShown(service, row.stage) ? repo.boxPapersOf(row.id, companyId) : null,
      boxes.detailsFor(row, service, companyId),
      boxes.arrivalFor(row, service, companyId),
      boxes.correctionsFor(row.id, agent, companyId),
    ]);
    const booked = bookingsOf(row, waiting.get(row.id) ?? [], agent);
    const box = fillOf(row, service, planningPct, cargo, booked.inside);
    const mine: OwnShipments = own.get(row.id) ?? new Map();
    const bookings = booked.mine.map((b) => agentBooking(b, notCountedWhy(row, b) ?? ""));
    const answered = decided.map(agentAnswered);
    const refused = answered.filter((b) => b.status === "refused").length;
    return { sailing: agentSailing({ ...toItem(row, service), ...arrivals.get(row.id) }, service, box, mine, bookings.length, refused), box: agentBox(box, mine, bookings, papers), answered, record, details, arrival, corrections };
  }

  /** The agent's own import sailing: its box is the agent's to describe. Not found on an export service, whose box we fill. */
  private async filledBy(id: string, caller: Caller) {
    const agent = await this.bookingAgent(caller);
    const { row, service } = await this.found(id, agent, caller.companyID);
    if (!agentRunsBoxes(service)) throw APIError.notFound("Sailing not found");
    return { agent, row, service };
  }

  /** The agent's details of its box: container, seal, weights, Master B/L (coLoadingAgentBox.service). */
  async saveBoxDetails(id: string, details: AgentBoxDetails, expected: string | null, caller: Caller): Promise<{ at: string | null }> {
    const { agent, row, service } = await this.filledBy(id, caller);
    return boxes.save(row, service, agent, details, expected, caller);
  }

  async sendCorrection(id: string, kind: string, text: string, caller: Caller): Promise<void> {
    const { agent, row, service } = await this.filledBy(id, caller);
    await boxes.correct(row, service, agent, kind, text, caller);
  }

  async found(id: string, agentCustomerId: string, companyId: string) {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    const service = row ? (await this.servicesOf(agentCustomerId, companyId)).find((s) => s.id === row.serviceId) : undefined;
    if (!row || !service) throw APIError.notFound("Sailing not found");
    return { row, service };
  }

  /** Booking is the agent's own act: our people link shipments on the sailing itself. */
  async bookingAgent(caller: Caller): Promise<string> {
    if (caller.role !== AGENT_ROLE) throw APIError.permissionDenied("Only the handling agent books cargo here. Link shipments on the sailing's Linked shipments.");
    return this.agentOf(caller, undefined);
  }

  /** Of these shipments, those the sailing's service takes: what linking them would refuse is not offered, nor booked. */
  private async refusalsOf(shipmentIds: string[], sailingId: string, service: { serviceName: string; mode: string; direction: string }, companyId: string): Promise<Map<string, { jobNumber: string; refusal: string | null }>> {
    const [shipments, on] = await Promise.all([repo.shipmentsToLink(shipmentIds, companyId), repo.sailingsOf(shipmentIds, companyId)]);
    const onSailing = new Map(on.map((l) => [l.shipmentId, { id: l.sailingId, name: "another sailing" }]));
    return new Map(shipments.map((s) => [s.id, { jobNumber: s.jobNumber, refusal: linkRefusal({ ...s, onSailing: onSailing.get(s.id) ?? null }, service.serviceName, sailingId, service.mode, service.direction) }]));
  }

  /** Our shipments that name the agent and may be booked on this sailing as nominated cargo, with the cargo they have, the newest first. `more`: older ones are left out. */
  async shipmentsToBook(id: string, caller: Caller): Promise<{ data: AgentShipmentToBook[]; more: boolean }> {
    const { companyID: companyId } = caller;
    const agent = await this.bookingAgent(caller);
    const { row, service } = await this.found(id, agent, companyId);
    this.requireBooksOnto(service);
    const { shipments, more } = await bookingRepo.shipmentsToBook(agent, companyId, service);
    const ids = shipments.map((s) => s.id);
    const [judged, cargo] = await Promise.all([this.refusalsOf(ids, row.id, service, companyId), repo.cargoOfShipments(ids, companyId)]);
    const data = shipments.flatMap((s): AgentShipmentToBook[] => {
      const [verdict, own] = [judged.get(s.id), cargo.get(s.id)];
      if (!verdict || verdict.refusal || !own) return [];
      const { colli, weightKg, volumeCbm } = boxFigures(own);
      return [{ id: s.id, jobNumber: verdict.jobNumber, shipper: s.shipper, consignee: s.consignee, cargoDescription: s.cargoDescription, colli, weightKg, volumeCbm, dangerous: own.dangerous.trim().toLowerCase() === "yes" }];
    });
    return { data, more };
  }

  /**
   * Books cargo on a sailing: it takes its room in the box at once and waits for our people. `requestId`: the form's own
   * id, the same on a second send after a lost answer, which gets the booking made then; none from an older page.
   */
  async book(id: string, kind: string, shipmentId: string | null, input: AgentBookingInput, caller: Caller, requestId?: string): Promise<{ id: string }> {
    const { companyID: companyId } = caller;
    const agent = await this.bookingAgent(caller);
    const { row, service } = await this.found(id, agent, companyId);
    this.requireBooksOnto(service);
    if (!isBookingKind(kind)) throw APIError.invalidArgument("A shipment is either Nominated or Routed.");
    if (requestId !== undefined && !isUuid(requestId)) throw APIError.invalidArgument("Open the form again: its request could not be told apart.");
    if (shipmentId && kind !== "nominated") throw APIError.invalidArgument("Only a nominated booking names one of our shipments.");
    let fields = this.checked(kind, input, !!shipmentId);
    let jobNumber = "";
    // Asked before the shipment is judged: the first send's own booking is why it cannot be booked again.
    const typed = { sailingId: row.id, kind, shipmentId: shipmentId?.toLowerCase() ?? null, fields };
    const sentAlready = async () => {
      const sent = requestId ? await bookingRepo.byRequest(requestId, agent, companyId) : null;
      return sent && { id: this.sentBefore(sent, typed) };
    };
    const sent = await sentAlready();
    if (sent) return sent;
    if (shipmentId) {
      // One not the agent's own is not found, whatever it is: nothing is told about it.
      const named = await bookingRepo.shipmentToBook(shipmentId, agent, companyId);
      const verdict = named && (await this.refusalsOf([named.id], row.id, service, companyId)).get(named.id);
      if (!named || !verdict || verdict.refusal) {
        // The first send may have been written since it was asked for above.
        const sentMeanwhile = await sentAlready();
        if (sentMeanwhile) return sentMeanwhile;
      }
      if (!named) throw APIError.notFound("This shipment cannot be booked: it is booked or on a sailing already, or it no longer names your company.");
      if (!verdict || verdict.refusal) throw APIError.failedPrecondition(verdict?.refusal ?? "This shipment cannot be booked.");
      jobNumber = verdict.jobNumber;
      // Its parties are the shipment's own, not what was typed.
      fields = { ...fields, shipper: named.shipper, consignee: named.consignee };
    }
    const fits = await this.roomFor(row, service, fields, null, companyId);
    const outcome = await withDailyLimit({ serviceId: service.id, agentCustomerId: agent }, caller, async () => bookingRepo.create({ sailingId: row.id, agentCustomerId: agent, kind, shipmentId: shipmentId?.toLowerCase() ?? null, jobNumber, fields, requestId }, companyId, await this.by(caller), (sailing, waiting, service, sum, requests) => {
      // Closed, or given to another agent, since it was read above: gone from this agent's portal.
      if (!service || service.closedAt || service.handlingAgentId !== agent) throw APIError.notFound("Sailing not found");
      this.requireOpen(sailing);
      requireUnderDaily(requests);
      if (waiting >= WAITING_MAX) throw APIError.failedPrecondition(`You have ${waiting} bookings waiting on this sailing: no more can be added until some are accepted.`);
      fits(sum);
    }, dayStart()));
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "taken") throw APIError.alreadyExists("This shipment is booked already.");
    if (!("earlier" in outcome)) await this.told(row, agent, "Booked", kind, fields, jobNumber, caller, outcome.shipmentId);
    // The first send was still being written when this one was read.
    return { id: "earlier" in outcome ? this.sentBefore(outcome.earlier, typed) : outcome.id };
  }

  /** Changes a booking that still waits, while the sailing is open. Its kind and the shipment it names stay. */
  async changeBooking(id: string, input: AgentBookingInput, expected: string, caller: Caller): Promise<void> {
    const { booking, jobNumber, row, service } = await this.ownBooking(id, caller);
    const fields = this.checked(booking.kind as BookingKind, { ...input, more: input.more ?? booking.more ?? undefined }, !!booking.shipmentId);
    const named = booking.shipmentId ? { shipper: booking.shipper, consignee: booking.consignee } : {};
    const fits = await this.roomFor(row, service, fields, booking, caller.companyID);
    const judge = (sailing: CoLoadingSailingRecord, sum: WaitingSum) => {
      this.requireOpen(sailing);
      fits(sum);
    };
    this.settled(await bookingRepo.change(booking, { ...fields, ...named }, expected, jobNumber, await this.by(caller), judge));
    await this.told(row, booking.agentCustomerId, "Changed its booking", booking.kind, { ...fields, ...named }, jobNumber, caller, booking.shipmentId);
  }

  /**
   * The check, for the transaction that writes it, that a booking fits in the real box: over the planned limit it is taken, over
   * what the containers hold never - it takes its room at once (Council Outlay 18, R1). `was`: the booking being changed; its
   * figures may always go down, also in a box that is overfull already. Refused too when the bookings grew since the box was measured here.
   */
  private async roomFor(row: CoLoadingSailingRecord, service: Parameters<typeof fillOf>[1], fields: BookingFields, was: CoLoadingAgentBookingRecord | null, companyId: string): Promise<(sum: WaitingSum) => void> {
    // The bookings first: one made while the rest is read is then seen as new.
    const waiting = (await bookingRepo.waitingOf([row.id], companyId)).get(row.id) ?? [];
    const [planningPct, cargo] = await Promise.all([coLoadingServiceService.planningVolumePct(companyId), repo.boxShipments(row.id, companyId)]);
    const others = waiting.filter((b) => b.id !== was?.id && notCountedWhy(row, b) === null).map(inBox);
    const more = (now: number, before: string | undefined) => (before !== undefined && now <= Number(before) ? 0 : now);
    const over = overRealBox(
      fillOf(row, service, planningPct, cargo, others),
      { weightKg: more(fields.weightKg, was?.weightKg), volumeCbm: more(fields.volumeCbm, was?.volumeCbm) },
      was ? "Nothing was saved. Book the rest on another sailing, or ask us." : "Nothing was booked. Book it on another sailing, or ask us.",
    );
    const seen = { weightKg: waiting.reduce((n, b) => n + Number(b.weightKg), 0), volumeCbm: waiting.reduce((n, b) => n + Number(b.volumeCbm), 0) };
    return (sum) => {
      if (over) throw APIError.failedPrecondition(over);
      if (sum.weightKg > seen.weightKg + 0.01 || sum.volumeCbm > seen.volumeCbm + 0.0001) throw APIError.aborted("Something was booked on this sailing meanwhile: nothing was saved. Send it again.");
    };
  }

  /** Withdraws a booking that still waits; also once the sailing is closed for cargo, so that cargo not coming frees its room. */
  async withdrawBooking(id: string, expected: string, caller: Caller): Promise<void> {
    const { booking, jobNumber, row } = await this.ownBooking(id, caller);
    this.settled(await bookingRepo.change(booking, null, expected, jobNumber, await this.by(caller), () => undefined));
    await this.told(row, booking.agentCustomerId, "Withdrew its booking", booking.kind, { shipper: booking.shipper, colli: booking.colli, weightKg: Number(booking.weightKg), volumeCbm: Number(booking.volumeCbm) }, jobNumber, caller, booking.shipmentId);
  }

  /** The agent's own booking, in the record. That it waits for us, the bell says by itself. */
  private told(sailing: CoLoadingSailingRecord, agentCustomerId: string, did: string, kind: string, cargo: Parameters<typeof cargoWords>[1], jobNumber: string, caller: Caller, shipmentId: string | null): Promise<void> {
    return coLoadingAgentRecordService.add("agent", { serviceId: sailing.serviceId, agentCustomerId, sailingId: sailing.id, did: "booked", shipmentIds: shipmentId ? [shipmentId] : [], text: `${did}: ${cargoWords(kind, cargo, jobNumber)}` }, caller);
  }

  private async ownBooking(id: string, caller: Caller) {
    const agent = await this.bookingAgent(caller);
    const booking = isUuid(id) ? await bookingRepo.get(id, agent, caller.companyID) : null;
    if (!booking) throw APIError.notFound("Booking not found");
    // Of a sailing the agent still sees: not once another agent handles the service.
    const { row, service } = await this.found(booking.sailingId, agent, caller.companyID);
    const jobNumber = booking.shipmentId ? ((await repo.shipmentsToLink([booking.shipmentId], caller.companyID))[0]?.jobNumber ?? "") : "";
    return { booking, jobNumber, row, service };
  }

  /**
   * The booking a lost answer was about. What was changed in the form since is not written, and a booking withdrawn or
   * refused since holds no room any more: either is said rather than taken for booked.
   */
  private sentBefore(sent: CoLoadingAgentBookingRecord, { sailingId, kind, shipmentId, fields }: { sailingId: string; kind: BookingKind; shipmentId: string | null; fields: BookingFields }): string {
    if (sent.status === "withdrawn" || sent.status === "refused") throw APIError.failedPrecondition(`This booking was sent already and has been ${sent.status} since: to book the cargo again, close this form and open a new one.`);
    if (sent.sailingId !== sailingId) throw APIError.failedPrecondition("This booking was sent already, for another sailing: close this form and look for it there.");
    const kept = { ...sent, weightKg: Number(sent.weightKg), volumeCbm: Number(sent.volumeCbm), more: sent.more ?? NO_MORE };
    // The parties of a booking that names a shipment are the shipment's own. One of new cargo names its shipment once it is accepted.
    const { shipper, consignee, ...cargo } = fields;
    const typed = shipmentId ? cargo : { ...cargo, shipper, consignee };
    const sameShipment = sent.shipmentId === shipmentId || (shipmentId === null && sent.status === "accepted");
    const same = sent.kind === kind && sameShipment && (Object.keys(typed) as (keyof typeof typed)[]).every((k) => isDeepStrictEqual(typed[k], kept[k]));
    if (!same && sent.status === "accepted") throw APIError.failedPrecondition("This booking was sent already, before your last changes, and has been accepted: close this form and ask for the change on the booking.");
    if (!same) throw APIError.failedPrecondition("This booking was sent already, before your last changes: close this form and change the booking on the sailing's page.");
    return sent.id;
  }

  private checked(kind: BookingKind, input: AgentBookingInput, named: boolean): BookingFields {
    const result = checkBooking(kind, input, named);
    if ("error" in result) throw APIError.invalidArgument(result.error);
    return result.fields;
  }

  /** On an import service the agent fills the boxes itself from its queue (coLoadingAgentQueue.service). Bookings made on its sailings before that stay to be answered. */
  private requireBooksOnto(service: { direction: string }): void {
    if (agentRunsBoxes(service)) throw APIError.failedPrecondition("On an import service, book the cargo under Your shipments: once we confirm it, you put it in a box yourself.");
  }

  private requireOpen(sailing: { stage: string; departureDate: string | null }): void {
    const closed = bookingClosed(sailing, today());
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

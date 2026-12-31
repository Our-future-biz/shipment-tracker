import type { AgentAnsweredBooking, AgentBooking, AgentBookingMore, AgentBox, AgentHomeBooking, AgentSailing, AgentShipment, BoxMeter, BoxUtilization, CoLoadingSailingItem } from "../interfaces/interfaces";
import { boxFillOf } from "./boxUtilization";
import { bookingFreightTons } from "./coLoadingBooking";
import { aboard } from "./coLoadingLoadState";

// What the handling agent of a Co-Loading service is answered in the agent portal (owner's request, 29 Dec 2026):
// the sailing, how full its box is, its own shipments and bookings, and the rest of the cargo as figures only. Every
// answer is written out field by field, never copied whole: a field added to a sailing or a box later - money,
// a customer, a remark of ours - reaches the agent only once it is named here. Pure.

/** The agent's own shipments of a sailing: what the box's rows do not hold, by shipment id. */
export type OwnShipments = ReadonlyMap<string, { shipper: string; consignee: string; houseBolNumber: string }>;

/** The papers of every shipment in the box, by shipment id: only where the agent may see the whole box by name (wholeBoxShown). */
export type BoxPapers = OwnShipments;

/** Whether the agent sees the whole box by name (Council Outlay 18, B3, D14): on an export service, which it unpacks, once it is closed for cargo and unless a manager turned it off. */
export const wholeBoxShown = (service: { direction: string; agentManifest: boolean }, stage: string): boolean => service.direction === "export" && service.agentManifest && stage !== "open";

/** What else a booking says, written out field by field as the rest. */
export const moreItem = (m: AgentBookingMore): AgentBookingMore => ({
  packages: m.packages.map((p) => ({ pieces: p.pieces, packageType: p.packageType, lengthCm: p.lengthCm, widthCm: p.widthCm, heightCm: p.heightCm, notStackable: p.notStackable })),
  incoterm: m.incoterm,
  readyOn: m.readyOn,
  shipperContact: m.shipperContact,
  notifyParty: m.notifyParty,
  orderNumbers: m.orderNumbers,
  remark: m.remark,
});

/** The agent's own waiting booking, for itself: with the money it gave. `b.notCounted`: why it takes no room in the box, or "". */
export const agentBooking = (
  b: { more?: AgentBookingMore | null; id: string; kind: string; jobNumber: string; shipper: string; consignee: string; reference: string; cargoDescription: string; colli: number; weightKg: string; volumeCbm: string; dangerous: boolean; adrUn: string; adrClass: string; adrProperName: string; adrPackingGroup: string; dangerousStated: boolean; charges: AgentBooking["charges"]; createdByName: string; updatedAt: Date },
  notCounted: string,
): AgentBooking => ({
  id: b.id,
  kind: b.kind as AgentBooking["kind"],
  jobNumber: b.jobNumber,
  shipper: b.shipper,
  consignee: b.consignee,
  reference: b.reference,
  cargoDescription: b.cargoDescription,
  colli: b.colli,
  weightKg: Number(b.weightKg),
  volumeCbm: Number(b.volumeCbm),
  freightTons: bookingFreightTons(Number(b.weightKg), Number(b.volumeCbm)),
  dangerous: b.dangerous,
  adrUn: b.adrUn,
  adrClass: b.adrClass,
  adrProperName: b.adrProperName,
  adrPackingGroup: b.adrPackingGroup,
  dangerousStated: b.dangerousStated,
  ...(b.more ? { more: moreItem(b.more) } : {}),
  charges: b.charges.map((c) => ({ type: c.type, what: c.what, amount: c.amount, currency: c.currency })),
  notCounted,
  bookedByName: b.createdByName,
  updatedAt: b.updatedAt.toISOString(),
});

/** Our answer to the agent's booking. The reason goes out with a refusal only: one kept with an acceptance is a remark of ours. */
export function agentAnswered(
  b: { id: string; kind: string; status: string; sailingId: string; jobNumber: string; shipmentCancelled: boolean; onSailingId: string | null; shipper: string; consignee: string; reference: string; cargoDescription: string; colli: number; weightKg: string; volumeCbm: string; charges: AgentBooking["charges"]; decisionReason: string; decidedAt: Date | null; updatedAt: Date },
): AgentAnsweredBooking {
  const refused = b.status === "refused";
  return {
    id: b.id,
    kind: b.kind as AgentBooking["kind"],
    status: refused ? "refused" : "accepted",
    jobNumber: b.jobNumber,
    shipper: b.shipper,
    consignee: b.consignee,
    reference: b.reference,
    cargoDescription: b.cargoDescription,
    colli: b.colli,
    weightKg: Number(b.weightKg),
    volumeCbm: Number(b.volumeCbm),
    charges: b.charges.map((c) => ({ type: c.type, what: c.what, amount: c.amount, currency: c.currency })),
    reason: refused ? b.decisionReason : "",
    shipmentIs: refused ? "" : b.shipmentCancelled ? "cancelled" : b.onSailingId === b.sailingId ? "in_box" : "off_sailing",
    decidedAt: (b.decidedAt ?? b.updatedAt).toISOString(),
  };
}

/** A booking in the agent's list across sailings. */
export function agentHomeBooking(b: Parameters<typeof agentAnswered>[0] & { serviceId: string; vessel: string; voyage: string; createdAt: Date }): AgentHomeBooking {
  const waits = b.status === "waiting";
  const answer = waits ? null : agentAnswered(b);
  return {
    id: b.id,
    serviceId: b.serviceId,
    sailingId: b.sailingId,
    sailing: [b.vessel, b.voyage].filter(Boolean).join(" "),
    kind: b.kind as AgentBooking["kind"],
    status: answer?.status ?? "waiting",
    jobNumber: b.jobNumber,
    shipper: b.shipper,
    consignee: b.consignee,
    reference: b.reference,
    cargoDescription: b.cargoDescription,
    colli: b.colli,
    weightKg: Number(b.weightKg),
    volumeCbm: Number(b.volumeCbm),
    reason: answer?.reason ?? "",
    shipmentIs: answer?.shipmentIs ?? "",
    at: answer?.decidedAt ?? b.createdAt.toISOString(),
  };
}

const round = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const meterOf = (m: BoxMeter | null): BoxMeter | null => (m ? { used: m.used, limit: m.limit, max: m.max, pct: m.pct, free: m.free, state: m.state } : null);

/** A sailing in the agent's list and at the top of its page. */
export function agentSailing(item: CoLoadingSailingItem, service: { name: string; direction: string }, box: BoxUtilization, own: OwnShipments, ownBookings = 0, ownRefused = 0): AgentSailing {
  const arrival = item.masterJobArrival;
  return {
    id: item.id,
    serviceId: item.serviceId,
    serviceLabel: service.name,
    direction: service.direction,
    vessel: item.vessel,
    voyage: item.voyage,
    pol: item.pol,
    pod: item.pod,
    hub: item.hub,
    containerType: item.containerType,
    containerCount: item.containerCount,
    cutoffDate: item.cutoffDate,
    departureDate: item.departureDate,
    etaPort: item.etaPort ?? null,
    availableAtHub: item.availableAtHub ?? null,
    masterJobArrival: arrival ? { estimatedArrival: arrival.estimatedArrival, actualArrival: arrival.actualArrival, availableAtHub: arrival.availableAtHub } : null,
    stage: item.stage,
    fill: boxFillOf(box),
    free: { cbm: box.volume?.free ?? null, kg: box.weight?.free ?? null },
    ownShipments: box.rows.filter((r) => r.counted && own.has(r.shipmentId)).length,
    ownBookings,
    ownRefused,
  };
}

/**
 * Its box: the same meters our people see, the agent's own shipments and
 * bookings in full, all other cargo in the box line by line with no name (not what was Short-shipped) - named by its papers
 * where `papers` are given. The totals count the bookings too: what the meters say is used.
 */
export function agentBox(box: BoxUtilization, own: OwnShipments, bookings: AgentBooking[] = [], papers: BoxPapers | null = null): AgentBox {
  const mine = new Set(bookings.map((b) => b.id));
  const waiting = box.waiting ?? [];
  const plus = (of: (b: (typeof waiting)[number]) => number) => waiting.reduce((n, b) => n + of(b), 0);
  const figures = (f: { colli: number; weightKg: number; volumeCbm: number; freightTons: number }, waits: boolean) => ({ colli: f.colli, weightKg: f.weightKg, volumeCbm: f.volumeCbm, freightTons: f.freightTons, waiting: waits });
  const named = (r: BoxUtilization["rows"][number], p: { shipper: string; consignee: string; houseBolNumber: string } | undefined) =>
    p ? { named: { houseBolNumber: p.houseBolNumber, shipper: p.shipper, consignee: p.consignee, dangerous: r.dangerous, adr: [...r.adr] } } : {};
  const c = box.capacity;
  return {
    containerType: box.containerType,
    capacity: c
      ? {
          containerType: c.containerType,
          insideCbm: c.insideCbm,
          planningCbm: c.planningCbm,
          standardKg: c.standardKg,
          heavyTestedKg: c.heavyTestedKg,
          maxKg: c.maxKg,
          inlandKg: c.inlandKg,
          planningPct: c.planningPct,
          containers: c.containers,
          ...(c.asItLeft ? { asItLeft: true } : {}),
        }
      : null,
    volume: meterOf(box.volume),
    weight: meterOf(box.weight),
    fullPct: box.fullPct,
    limitedBy: box.limitedBy,
    totals: {
      shipments: box.totals.shipments + waiting.length,
      colli: box.totals.colli + plus((b) => b.colli),
      weightKg: round(box.totals.weightKg + plus((b) => b.weightKg), 1),
      volumeCbm: round(box.totals.volumeCbm + plus((b) => b.volumeCbm), 3),
      freightTons: round(box.totals.freightTons + plus((b) => b.freightTons), 3),
    },
    missing: { weight: box.missing.weight, volume: box.missing.volume },
    own: box.rows.flatMap((r): AgentShipment[] => {
      const facts = own.get(r.shipmentId);
      if (!facts) return [];
      return [
        {
          id: r.shipmentId,
          jobNumber: r.jobNumber,
          houseBolNumber: facts.houseBolNumber,
          shipper: facts.shipper,
          consignee: facts.consignee,
          customer: r.customer,
          cancelled: !r.counted,
          colli: r.colli,
          weightKg: r.weightKg,
          volumeCbm: r.volumeCbm,
          freightTons: r.freightTons,
          weightMissing: r.weightMissing,
          volumeMissing: r.volumeMissing,
          notStackable: r.notStackable,
          dangerous: r.dangerous,
          adr: [...r.adr],
          outOfGauge: r.outOfGauge,
          temperatureControlled: r.temperatureControlled,
          loadState: r.loadState ?? "booked",
          loadNote: r.loadNote ?? "",
        },
      ];
    }),
    bookings,
    others: [...box.rows.filter((r) => aboard(r) && !own.has(r.shipmentId)).map((r) => ({ ...figures(r, false), ...named(r, papers?.get(r.shipmentId)) })), ...waiting.filter((b) => !mine.has(b.id)).map((b) => figures(b, true))].sort((a, b) => b.freightTons - a.freightTons),
  };
}

/** What takes cargo first, the soonest by what closes - the cut-off, else the departure - then the undated; after them those closed for cargo, and last those whose departure day has passed. */
export const agentOrder = (today: string) => (a: AgentSailing, b: AgentSailing): number => {
  const rank = (s: AgentSailing) => (s.departureDate !== null && s.departureDate < today ? 2 : s.stage === "open" ? 0 : 1);
  const day = (s: AgentSailing) => s.cutoffDate ?? s.departureDate ?? "9999-12-31";
  return rank(a) - rank(b) || day(a).localeCompare(day(b)) || a.vessel.localeCompare(b.vessel);
};

import type { AgentBox, AgentSailing, AgentShipment, BoxMeter, BoxUtilization, CoLoadingSailingItem } from "../interfaces/interfaces";
import { boxFillOf } from "./boxUtilization";

// What the handling agent of a Co-Loading service is answered in the agent portal (owner's request, 29 Dec 2026):
// the sailing, how full its box is, its own shipments, and the rest of the cargo as one line of figures. Every
// answer is written out field by field, never copied whole: a field added to a sailing or a box later - money,
// a customer, a remark of ours - reaches the agent only once it is named here. Pure.

/** The agent's own shipments of a sailing: what the box's rows do not hold, by shipment id. */
export type OwnShipments = ReadonlyMap<string, { shipper: string; consignee: string; houseBolNumber: string }>;

const round = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const meterOf = (m: BoxMeter | null): BoxMeter | null => (m ? { used: m.used, limit: m.limit, max: m.max, pct: m.pct, free: m.free, state: m.state } : null);

/** A sailing in the agent's list and at the top of its page. */
export function agentSailing(item: CoLoadingSailingItem, service: { name: string; direction: string }, box: BoxUtilization, own: OwnShipments): AgentSailing {
  const arrival = item.masterJobArrival;
  return {
    id: item.id,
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
  };
}

/** Its box: the same meters and totals our people see, the agent's own shipments in full, all other cargo as one sum. */
export function agentBox(box: BoxUtilization, own: OwnShipments): AgentBox {
  const others = box.rows.filter((r) => r.counted && !own.has(r.shipmentId));
  const sum = (of: (r: BoxUtilization["rows"][number]) => number) => others.reduce((n, r) => n + of(r), 0);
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
    totals: { shipments: box.totals.shipments, colli: box.totals.colli, weightKg: box.totals.weightKg, volumeCbm: box.totals.volumeCbm, freightTons: box.totals.freightTons },
    missing: { weight: box.missing.weight, volume: box.missing.volume },
    own: box.rows.flatMap((r): AgentShipment[] => {
      const facts = own.get(r.shipmentId);
      if (!facts) return [];
      return [
        {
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
        },
      ];
    }),
    others: { shipments: others.length, colli: sum((r) => r.colli), weightKg: round(sum((r) => r.weightKg), 1), volumeCbm: round(sum((r) => r.volumeCbm), 3), freightTons: round(sum((r) => r.freightTons), 3) },
  };
}

/** The soonest first by what closes: the cut-off, else the departure; the undated last. */
export const agentOrder = (a: AgentSailing, b: AgentSailing): number => {
  const day = (s: AgentSailing) => s.cutoffDate ?? s.departureDate ?? "9999-12-31";
  return day(a).localeCompare(day(b)) || a.vessel.localeCompare(b.vessel);
};

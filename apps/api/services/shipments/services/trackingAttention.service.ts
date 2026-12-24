import { businessDay } from "../../../lib/businessDate";
import type { TrackingAttentionItem } from "../interfaces/interfaces";
import { CLOCK_EVENT_KINDS, clockApplies, clockOf, type ClockEvent } from "../lib/detentionClock";
import { unlimited, type Limit } from "../lib/readLimiter";
import { DEFAULT_ATTENTION_RULES, attentionFlags, type AttentionFacts, type AttentionShipment } from "../lib/trackingAttention";
import { containerRepository } from "../repositories/container.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { shipmentTrackingEventRepository } from "../repositories/shipmentTrackingEvent.repository";
import { companyHolidays } from "./companyHolidays";

/** How many shipments are looked at, those that happened longest ago first; the answer says when there were more. */
export const TRACKING_ATTENTION_LIMIT = 1000;

/**
 * What lib/trackingAttention needs to know about these shipments beyond their own columns, by
 * shipment id: the dates waiting to be confirmed, the last event, the hub arrival, what the
 * customer was last told and the boxes' free time clocks on `today`. Six reads for all of them
 * together, whoever asks (Needs Attention, Shipments → Managers), so both judge by the same facts.
 *
 * `clockEventsRead` is the sixth read - the shipments' events of CLOCK_EVENT_KINDS - for a caller
 * that reads the events anyway and hands those over instead of having them read twice (Shipments →
 * Managers, with its timeline kinds). Left out, they are read here, as always.
 *
 * `run` is the limiter of the answer these reads are part of (lib/readLimiter: Shipments →
 * Managers sends its statements a few at a time); each read here goes through it. Left out, they
 * all run at once, as always.
 */
export async function attentionFactsOf(
  shipments: readonly (AttentionShipment & { id: string })[],
  companyId: string,
  today: string,
  clockEventsRead?: Promise<readonly (ClockEvent & { shipmentId: string })[]>,
  run: Limit = unlimited,
): Promise<Map<string, AttentionFacts>> {
  const ids = shipments.map((s) => s.id);
  const [proposed, latest, hub, notices, boxes, clockEvents] = await Promise.all([
    run(() => shipmentTrackingEventRepository.proposedOn(ids, companyId)),
    run(() => shipmentTrackingEventRepository.latestPerShipment(ids, companyId)),
    run(() => shipmentTrackingEventRepository.arrivedAtHub(ids, companyId)),
    run(() => shipmentCustomerNoticeRepository.latestPerShipment(ids, companyId)),
    run(() => containerRepository.withFreeTime(ids, companyId)),
    clockEventsRead ?? run(() => shipmentTrackingEventRepository.ofKinds(ids, companyId, CLOCK_EVENT_KINDS)),
  ]);
  // Each shipment's rows, in the order they were read.
  const byShipment = <R extends { shipmentId: string }>(rows: readonly R[]) => {
    const map = new Map<string, R[]>();
    for (const row of rows) {
      const list = map.get(row.shipmentId) ?? [];
      list.push(row);
      map.set(row.shipmentId, list);
    }
    return map;
  };
  const proposedOf = byShipment(proposed);
  const boxesOf = byShipment(boxes);
  const clockEventsOf = byShipment(clockEvents);
  return new Map(
    shipments.map((s): [string, AttentionFacts] => [
      s.id,
      {
        proposed: proposedOf.get(s.id) ?? [],
        lastEventDay: latest.get(s.id)?.occurredOn ?? null,
        arrivedAtHub: hub.has(s.id),
        lastNotice: notices.get(s.id) ?? null,
        clocks: clockApplies(s)
          ? (boxesOf.get(s.id) ?? []).filter((b) => b.containerNumber).map((b) => ({ containerNumber: b.containerNumber, clock: clockOf(b, clockEventsOf.get(s.id) ?? [], today) }))
          : [],
      },
    ]),
  );
}

class TrackingAttentionService {
  /** The company's active shipments whose dates need a look, those with something urgent first. */
  async list(companyId: string, now = new Date()): Promise<{ items: TrackingAttentionItem[]; capped: boolean }> {
    const rows = await shipmentRepository.trackingAttentionCandidates(companyId, TRACKING_ATTENTION_LIMIT + 1);
    const shipments = rows.slice(0, TRACKING_ATTENTION_LIMIT);
    const today = businessDay(now);
    // Working days without the days off the company uploaded, as Shipments → Managers counts them.
    const [facts, uploaded] = await Promise.all([attentionFactsOf(shipments, companyId, today), companyHolidays(companyId, today)]);
    const rules = { ...DEFAULT_ATTENTION_RULES, extraHolidays: uploaded ?? [] };
    const items = shipments.flatMap((s): TrackingAttentionItem[] => {
      const flags = attentionFlags(s, facts.get(s.id)!, today, rules);
      if (flags.length === 0) return [];
      const { id, jobNumber, customerId, customer, tradeDirection, status } = s;
      return [{ id, jobNumber, customerId, customer, tradeDirection, status, flags }];
    });
    items.sort((a, b) => Number(b.flags[0]!.severity === "urgent") - Number(a.flags[0]!.severity === "urgent") || a.jobNumber.localeCompare(b.jobNumber));
    return { items, capped: rows.length > TRACKING_ATTENTION_LIMIT };
  }
}

export const trackingAttentionService = new TrackingAttentionService();

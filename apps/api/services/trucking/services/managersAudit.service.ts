import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { TruckingAudit, TruckingAuditKey, TruckingAuditList } from "../interfaces/managers.interfaces";
import { AUDIT_DAYS, AUDIT_KEYS, AUDIT_LIST_LIMIT, auditRow } from "../lib/managersAudit";
import { auditCounts, auditEvents, type AuditEvent } from "../repositories/event.repository";
import { tariffRepository } from "../repositories/tariff.repository";

// The audit line of Trucking → Managers and the list behind each of its figures (Council Outlay 16, step 7). READ ONLY,
// and the whole company's: the FTL / LTL switch does not narrow it.

const since = (now: Date) => new Date(now.getTime() - AUDIT_DAYS * 86_400_000);

/** The hauliers named in the events; without the Customer Database the rows are still listed. */
async function haulierNames(events: readonly AuditEvent[]): Promise<Map<string, string>> {
  const ids = [...new Set(events.filter((e) => e.kind.startsWith("haulier_") && !e.payload.facts?.invoiceId).flatMap((e) => e.customerId ?? []))];
  if (!ids.length) return new Map();
  try {
    return new Map((await customers._internalHaulierList({ ids })).hauliers.map((h) => [h.id, h.companyName]));
  } catch (err) {
    log.warn("trucking: managers audit without the hauliers' names", { error: err instanceof Error ? err.message : String(err) });
    return new Map();
  }
}

class TruckingManagersAuditService {
  async line(companyId: string, now = new Date()): Promise<TruckingAudit> {
    const counts = await auditCounts(companyId, since(now));
    return { days: AUDIT_DAYS, items: AUDIT_KEYS.map((key) => ({ key, count: counts[key] })).filter((i) => i.count > 0) };
  }

  async list(companyId: string, key: TruckingAuditKey, now = new Date()): Promise<TruckingAuditList> {
    // One more than is shown tells whether there were more.
    const read = await auditEvents(companyId, key, since(now), AUDIT_LIST_LIMIT + 1);
    const events = read.slice(0, AUDIT_LIST_LIMIT);
    const tariffs = events.some((e) => e.payload.tariffId) ? await tariffRepository.list(companyId, {}) : [];
    const names = { hauliers: await haulierNames(events), tariffs: new Map(tariffs.map((t) => [t.id, t.name])) };
    return { days: AUDIT_DAYS, rows: events.map((e) => auditRow(e, names)), capped: read.length > events.length };
  }
}

export const truckingManagersAuditService = new TruckingManagersAuditService();

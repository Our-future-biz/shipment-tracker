import log from "encore.dev/log";
import type { Actor } from "../../../lib/rbac";
import type { TruckingManagersBadges, TruckingTabUrgent } from "../interfaces/managers.interfaces";
import { truckingManagersHauliersService } from "./managersHauliers.service";
import { truckingManagersMoneyService } from "./managersMoney.service";

// Trucking → Managers: the badges beside the Money and the Hauliers and prices tabs' names, which every tab shows. The
// browser reads these two figures, not the two whole tabs on every tab. Worked out by the tabs' own reads, one after the
// other (one manager must not hold the pool); a tab that cannot be read is null, never 0.

/** A tab's badge: its URGENT rows, partial when a part of it was not read (a signal null). */
export const tabUrgent = (tab: { signals: Record<string, unknown>; urgent: { total: number } }): TruckingTabUrgent => ({
  urgent: tab.urgent.total,
  partial: Object.values(tab.signals).some((s) => s === null),
});

async function badge(name: string, read: () => Promise<{ signals: Record<string, unknown>; urgent: { total: number } }>): Promise<TruckingTabUrgent | null> {
  try {
    return tabUrgent(await read());
  } catch (err) {
    log.warn("trucking: a managers tab's badge not read", { tab: name, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

class TruckingManagersBadgesService {
  async badges(actor: Actor, now = new Date()): Promise<TruckingManagersBadges> {
    const money = await badge("money", () => truckingManagersMoneyService.money(actor, null, now));
    const hauliers = await badge("hauliers", () => truckingManagersHauliersService.hauliers(actor, null, now));
    return { money, hauliers };
  }
}

export const truckingManagersBadgesService = new TruckingManagersBadgesService();

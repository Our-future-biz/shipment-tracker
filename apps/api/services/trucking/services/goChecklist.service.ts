import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { businessDay } from "../../../lib/businessDate";
import { companyUsersWithRoles } from "../../../lib/companyUsers";
import { goChecklist, goDay, type GoChecklist } from "../lib/goChecklist";
import { tariffRepository } from "../repositories/tariff.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { fuelIndexService } from "./fuelIndex.service";
import { haulierService } from "./haulier.service";
import { settingsService } from "./settings.service";
import { truckingSwitchService } from "./truckingSwitch.service";
import { userName } from "../lib/users";

/**
 * Ready for the go (Owl Council 3, step 8): the company's checklist read from what is set up now - the switch and its
 * pilot desk, the hauliers, the price lists valid on the cut-over day (today once it has passed), the settings. Read only.
 */
export async function goChecklistOf(companyId: string, now = new Date()): Promise<GoChecklist> {
  const today = businessDay(now);
  const sw = await truckingSwitchService.get(companyId, now);
  const day = goDay(sw.mode, sw.cutoverDay, today);
  const [users, hauliers, sell, buy, settings, fuel, linkRuns] = await Promise.all([
    sw.pilot.length || sw.finance.length ? companyUsersWithRoles().catch(() => []) : Promise.resolve([]),
    // Judged for the cut-over day, as the price lists are (Test Council S13-05).
    haulierService.list(companyId, {}, day),
    tariffRepository.list(companyId, { side: "SELL", scope: "FTL" }),
    tariffRepository.list(companyId, { side: "BUY", scope: "FTL" }),
    settingsService.get(companyId),
    fuelIndexService.list(companyId),
    consignmentRepository.linkRunsByHaulier(companyId),
  ]);
  const binding = await tariffRepository.bindingOn(
    companyId,
    [...sell, ...buy].map((t) => t.id),
    day,
  );
  const bindingIds = new Set(binding.map((v) => v.tariffId));
  const sellIds = new Set(sell.map((t) => t.id));
  const roleOf = new Map(users.map((u) => [u.id.toLowerCase(), u.role]));
  const firstIssue = (issues: { severity: string; message: string }[]) => (issues.find((i) => i.severity === "block") ?? issues[0])?.message ?? "";
  const nameOf = new Map(sell.map((t) => [t.id, t.name]));
  // The sales owner of each customer with a list of its own, and whether that person is on the pilot list
  // (Test Council S12-Q3). Nobody named = everybody gets in. A customer that cannot be read is left without one.
  const pilotIds = new Set(sw.pilot.map((p) => p.id.toLowerCase()));
  const salesOwners = new Map<string, { name: string; onPilot: boolean }>();
  for (const customerId of [...new Set(sell.flatMap((t) => (t.ownerCustomerId ? [t.ownerCustomerId] : [])))]) {
    try {
      const owner = (await customers.customerGet({ id: customerId })).customer.salesOwnerUserId;
      if (owner) salesOwners.set(customerId, { name: await userName(owner), onPilot: !pilotIds.size || pilotIds.has(owner.toLowerCase()) });
    } catch (err) {
      log.warn("trucking: a customer's sales owner was not read for Ready for the go", { customerId, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return goChecklist({
    today,
    switch: {
      mode: sw.mode,
      cutoverDay: sw.cutoverDay,
      pilot: sw.pilot.map((p) => ({ name: p.name, role: roleOf.get(p.id) ?? "", gone: p.gone, finance: p.finance })),
      finance: sw.finance.map((p) => ({ name: p.name, role: roleOf.get(p.id) ?? "", gone: p.gone })),
    },
    hauliers: hauliers.map((h) => ({ name: h.companyName, status: h.status, firstIssue: firstIssue(h.issues), inUse: h.inUse })),
    contractLists: sell.filter((t) => t.ownerCustomerId).map((t) => ({ name: t.name, binding: bindingIds.has(t.id), salesOwner: salesOwners.get(t.ownerCustomerId!) ?? null })),
    standardSell: sell.some((t) => !t.ownerCustomerId && bindingIds.has(t.id)),
    buyLists: buy.filter((t) => bindingIds.has(t.id)).length,
    activeServiceLevels: settings.serviceLevels.filter((l) => l.active).length,
    settings: { savedAt: settings.updatedAt, savedBy: settings.updatedBy },
    carrierConditions: !!settings.carrierConditions?.text?.trim(),
    adrAdviser: !!settings.adrSafetyAdviser?.name?.trim(),
    emailConfigured: settings.emailConfigured,
    fuelByIndex: binding.some((v) => v.input.surcharges.some((x) => x.code === "FUEL" && x.calc === "FUEL_INDEX")),
    fuelIndexSet: fuel.some((m) => m.month === day.slice(0, 7)),
    linkRuns,
    insuranceLists: binding.filter((v) => sellIds.has(v.tariffId) && v.input.surcharges.some((x) => x.code === "INSURANCE")).map((v) => nameOf.get(v.tariffId) ?? ""),
  });
}

import { businessDay } from "../../../lib/businessDate";
import { goChecklist, type GoChecklist } from "../lib/goChecklist";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tariffRepository } from "../repositories/tariff.repository";
import { fuelIndexService } from "./fuelIndex.service";
import { settingsService } from "./settings.service";

/**
 * Ready for the go (Owl Council 3, step 8): the company's checklist read from what is set up now - the price lists
 * valid today, the service levels, the settings, the carrier conditions - and from the
 * dangerous goods waiting for their pick-up. Read only.
 */
export async function goChecklistOf(companyId: string, now = new Date()): Promise<GoChecklist> {
  const day = businessDay(now);
  const [sell, buy, settings, fuel, adrWaiting] = await Promise.all([
    tariffRepository.list(companyId, { side: "SELL", scope: "FTL" }),
    tariffRepository.list(companyId, { side: "BUY", scope: "FTL" }),
    settingsService.get(companyId),
    fuelIndexService.list(companyId),
    consignmentRepository.adrBeforePickup(companyId),
  ]);
  const binding = await tariffRepository.bindingOn(
    companyId,
    [...sell, ...buy].map((t) => t.id),
    day,
  );
  const bindingIds = new Set(binding.map((v) => v.tariffId));
  const sellIds = new Set(sell.map((t) => t.id));
  const nameOf = new Map(sell.map((t) => [t.id, t.name]));
  return goChecklist({
    today: day,
    contractLists: sell.filter((t) => t.ownerCustomerId).map((t) => ({ name: t.name, binding: bindingIds.has(t.id) })),
    standardSell: sell.some((t) => !t.ownerCustomerId && bindingIds.has(t.id)),
    buyLists: buy.filter((t) => bindingIds.has(t.id)).length,
    activeServiceLevels: settings.serviceLevels.filter((l) => l.active).length,
    settings: { savedAt: settings.updatedAt, savedBy: settings.updatedBy },
    carrierConditions: !!settings.carrierConditions?.text?.trim(),
    adrAdviser: !!settings.adrSafetyAdviser?.name?.trim(),
    adrWaiting,
    emailConfigured: settings.emailConfigured,
    fuelByIndex: binding.some((v) => v.input.surcharges.some((x) => x.code === "FUEL" && x.calc === "FUEL_INDEX")),
    fuelIndexSet: fuel.some((m) => m.month === day.slice(0, 7)),
    insuranceLists: binding.filter((v) => sellIds.has(v.tariffId) && v.input.surcharges.some((x) => x.code === "INSURANCE")).map((v) => nameOf.get(v.tariffId) ?? ""),
  });
}

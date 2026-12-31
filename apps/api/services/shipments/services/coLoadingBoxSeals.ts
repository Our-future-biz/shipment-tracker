import { agentRunsBoxes } from "../lib/coLoadingAgentQueue";
import { boxLacks, hasContainers } from "../lib/coLoadingAgentBox";
import { FULL_LOAD } from "../lib/masterJobSync";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";

/** Whether the service's boxes need a container number and a seal before they depart: its handling agent fills them, and they are containers (Council Outlay 18, D12). */
export const needsSeals = (service: { direction: string; mode: string; handlingAgentId: string | null }): boolean => !!service.handlingAgentId && agentRunsBoxes(service) && hasContainers(service.mode);

/** The containers on the sailing's Master Job, with their seals: on a Full Load they are its shipments' own. None while the sailing has no Master Job. */
export async function masterJobSeals(masterJobId: string | null, companyId: string): Promise<{ containerNumber: string; sealNumber: string }[]> {
  const masterJob = masterJobId ? await masterJobRepository.getByIdForCompany(masterJobId, companyId) : null;
  if (!masterJob) return [];
  if (masterJob.loadType !== FULL_LOAD) return masterJobContainerRepository.listByMasterJobId(masterJob.id, companyId);
  const houses = await shipmentRepository.findByMasterJobId(masterJob.id, companyId);
  const byNumber = new Map<string, { containerNumber: string; sealNumber: string }>();
  for (const { containerNumber, sealNumber } of await containerRepository.listByShipmentIds(houses.map((h) => h.id), companyId))
    if (containerNumber && !byNumber.get(containerNumber)?.sealNumber.trim()) byNumber.set(containerNumber, { containerNumber, sealNumber });
  return [...byNumber.values()];
}

/** What the sailing's box still lacks before it departs, in words; "" for nothing, and where nothing is asked. */
export const lackingOf = (sailing: Pick<CoLoadingSailingRecord, "containerCount" | "agentBox">, service: Parameters<typeof needsSeals>[0], seals: readonly { containerNumber: string; sealNumber: string }[]): string =>
  needsSeals(service) ? boxLacks(sailing.containerCount, sailing.agentBox?.containers ?? [], seals) : "";

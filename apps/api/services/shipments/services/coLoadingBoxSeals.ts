import { agentRunsBoxes } from "../lib/coLoadingAgentQueue";
import { boxLacks, hasContainers } from "../lib/coLoadingAgentBox";
import { stillSent } from "../lib/masterJobFilings";
import { FULL_LOAD } from "../lib/masterJobSync";
import { containerRepository } from "../repositories/container.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobContainerRepository } from "../repositories/masterJobContainer.repository";
import { masterJobFilingRepository } from "../repositories/masterJobFiling.repository";
import { masterJobPlannedContainerRepository } from "../repositories/masterJobPlannedContainer.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { warehouseVgmOf } from "./coLoadingWarehouseFacts";
import { countedHouses } from "./masterJobBoxFollow";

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

/** Whether a box's service is one we fill and send ourselves: containers, and no handling agent who fills them (needsSeals asks those its own way). */
const ownBox = (service: Parameters<typeof needsSeals>[0]): boolean => hasContainers(service.mode) && !needsSeals(service);

/** Whether the VGM is to be on record before the box leaves: an export box of containers (SOLAS; Council Outlay 19, C3). */
export const needsVgm = (service: { direction: string; mode: string }): boolean => (service.direction ?? "").trim().toLowerCase() === "export" && hasContainers(service.mode);

/**
 * Whether the VGM of the sailing's box is on record: marked as sent on its Master Job - for the vessel and the shipments in it
 * now, as that page judges it - or a weight on every container of its plan, or marked as sent in our own warehouse on every
 * box made from it, as many as the sailing has. False while the sailing has no Master Job.
 */
export async function vgmOnRecord(masterJobId: string | null, companyId: string, boxes: number): Promise<boolean> {
  if (!masterJobId) return false;
  const sent = await masterJobFilingRepository.list(companyId, [masterJobId]);
  if (sent.some((f) => f.filing === "vgmClosing")) {
    const [masterJob, houses] = await Promise.all([masterJobRepository.getByIdForCompany(masterJobId, companyId), countedHouses(masterJobId, companyId)]);
    if (masterJob && stillSent("vgmClosing", masterJob, houses, sent)) return true;
  }
  const many = Math.max(1, boxes);
  const planned = await masterJobPlannedContainerRepository.list(masterJobId, companyId);
  if (planned.length >= many && planned.every((c) => c.vgmKg !== null)) return true;
  // The warehouse marks it on its own box. Not answering, it says nothing: the manager is asked why then, never stopped by it.
  const own = (await warehouseVgmOf(masterJobId)).boxes;
  return own.length >= many && own.every((b) => b.vgmSent && !b.sentDiffers);
}

/**
 * What a box we send ourselves has no record of as it leaves, in words; "" for nothing (Council Outlay 19, C3, answer
 * (a)): a number and a seal for every container, and the VGM on export. Unlike a box the agent fills, it still leaves:
 * a manager says why. `vgmKnown`: vgmOnRecord, asked only where needsVgm.
 */
export function ownBoxLacking(sailing: Pick<CoLoadingSailingRecord, "containerCount" | "agentBox">, service: Parameters<typeof needsSeals>[0], seals: readonly { containerNumber: string; sealNumber: string }[], vgmKnown: boolean): string {
  if (!ownBox(service)) return "";
  return [boxLacks(sailing.containerCount, sailing.agentBox?.containers ?? [], seals), needsVgm(service) && !vgmKnown ? "the VGM" : ""].filter(Boolean).join(" and ");
}

/** ownBoxLacking, with what it is judged on read: for the dialog that sets the sailing to Departed. */
export async function ownBoxLackingOf(sailing: Pick<CoLoadingSailingRecord, "containerCount" | "agentBox" | "masterJobId">, service: Parameters<typeof needsSeals>[0], companyId: string): Promise<string> {
  if (!ownBox(service)) return "";
  const [seals, vgmKnown] = await Promise.all([masterJobSeals(sailing.masterJobId, companyId), needsVgm(service) ? vgmOnRecord(sailing.masterJobId, companyId, sailing.containerCount) : true]);
  return ownBoxLacking(sailing, service, seals, vgmKnown);
}

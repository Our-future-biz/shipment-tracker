import { containerService } from "../services/container.service";
import { containerPositionRepository } from "../repositories/warehouseRecords.repository";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { CUSTOMS_CLEARED } from "../services/customs";

// What the tests written before Owl Council 2's step 10 do in one line where the seam now asks for it:
// the customs step before an import box is stripped (C7), and an export box made ready to leave - an
// export MRN and clearance for each stuffed house (C5) and the VGM sent (C13).

export const EXPORT_MRN = "26CZ51000012345678";

/** Records "cleared at the port" for an import box; an export box has no customs step (nothing done). */
export async function letUnload(boxId: string, companyId: string, userId: string): Promise<void> {
  // A note, so a box whose papers name a seal is let in too (its seal on the door is "none" here).
  await containerService.recordCustomsUnload(boxId, companyId, userId, { how: "cleared", sealArrived: "none", note: "test: cleared at the port" }).catch(() => undefined);
}

/** Gives each stuffed house an export MRN and customs clearance (T1 houses keep their status), and sends the VGM. */
export async function readyToLeave(boxId: string, companyId: string, userId: string): Promise<void> {
  const links = await containerPositionRepository.listForContainers([boxId], companyId);
  for (const l of links.filter((x) => x.stuffedAt)) {
    const m = await gateMovementRepository.findById(l.movementId, companyId);
    if (!m) continue;
    await gateMovementRepository.update(m.id, companyId, { departureMrn: m.departureMrn || EXPORT_MRN, ...(m.customsMode === "T1" ? {} : { customsStatus: CUSTOMS_CLEARED }) });
  }
  await containerService.sendVgm(boxId, companyId, userId, { tareKg: 2300 });
}

import log from "encore.dev/log";
import { trucking } from "~encore/clients";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";

/** A POD the customer may download from the job's tracking link: the job's file of it. */
export interface LinkPod {
  /** The file in the job's Documents */
  id: string;
  fileName: string;
  fileType: string;
  storageKey: string;
  /** When the goods were delivered; null when not stamped */
  deliveredAt: string | null;
}

/**
 * The PODs of the job its customer may download (Owl Council 3, S5): Trucking says which ones it stands behind
 * (stamped, checked by our team, not voided, not replaced), and the job's Documents hold the file Trucking handed
 * over (source ref "trucking:<sha256>"). Asked as the company's service identity - the customer's page has no
 * login. Not knowing is "none": the page is never failed for it.
 */
export async function customerPodsOf(shipmentId: string, companyId: string): Promise<LinkPod[]> {
  try {
    const { pods } = await trucking._internalCustomerPods({ shipmentId }, { authData: await serviceActor(companyId) });
    if (!pods.length) return [];
    const files = await shipmentAttachmentRepository.bySourceRefs(shipmentId, companyId, pods.map((p) => `trucking:${p.sha256}`));
    const byRef = new Map(files.map((f) => [f.sourceRef, f]));
    return pods.flatMap((p) => {
      const f = byRef.get(`trucking:${p.sha256}`);
      return f?.storageKey ? [{ id: f.id, fileName: f.fileName, fileType: f.fileType, storageKey: f.storageKey, deliveredAt: p.deliveredAt }] : [];
    });
  } catch (err) {
    log.warn(err, "customer page: the PODs not read", { shipmentId });
    return [];
  }
}

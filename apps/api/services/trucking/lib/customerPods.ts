// Which PODs a customer may download from the job's tracking link (Owl Council 3, S5): the POD Trucking hands to
// the job's Documents goes there the moment the POD is stamped - a haulier's upload before our team has looked at
// it - and a voided or replaced one stays there for the desk. The customer gets only a POD we stand behind: the
// consignment not cancelled, its POD stamped and checked by our team (clean or with remarks), and the file on file
// now (a replaced one is not). Pure.

import type { TruckingConsignmentRecord, TruckingDocumentRecord } from "../schemas/truckingConsignment.schema";

export interface CustomerPod {
  /** The file's fingerprint: the job's Documents hold it under the source ref "trucking:<sha256>" */
  sha256: string;
  fileName: string;
  consignmentRef: string;
  /** When the goods were delivered; null when the delivery was not stamped */
  deliveredAt: string | null;
}

export function customerPodsOf(
  consignments: readonly Pick<TruckingConsignmentRecord, "id" | "ref" | "cancelledAt" | "podReceivedAt" | "podCheckedAt" | "deliveredAt">[],
  pods: readonly Pick<TruckingDocumentRecord, "consignmentId" | "sha256" | "fileName">[],
): CustomerPod[] {
  const podOf = new Map(pods.map((p) => [p.consignmentId, p]));
  return consignments.flatMap((c) => {
    const pod = podOf.get(c.id);
    if (c.cancelledAt || !c.podReceivedAt || !c.podCheckedAt || !pod?.sha256) return [];
    return [{ sha256: pod.sha256, fileName: pod.fileName, consignmentRef: c.ref, deliveredAt: c.deliveredAt ? c.deliveredAt.toISOString() : null }];
  });
}

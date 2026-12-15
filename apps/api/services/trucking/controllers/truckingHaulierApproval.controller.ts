import { api } from "encore.dev/api";
import { checkHaulierVatNow } from "../services/vatRegister.service";
import { requireRole } from "../../../lib/rbac";
import { haulierService } from "../services/haulier.service";
import type { FileDownload, HaulierCertificateKind, TruckingHaulierResponse, TruckingHaulierVatCheckResponse } from "../interfaces/interfaces";

// A haulier's approval with its certificates (Owl Council 3, D17, H5): any user prepares the profile and attaches
// the insurance certificate, the licence (koncese) and - for ADR - the ADR certificate; a manager approves it, and
// only then do its insurance, licence, ADR and preferred lanes count.

interface HaulierCertificateRequest {
  customerId: string;
  kind: HaulierCertificateKind;
  fileName: string;
  /** PDF or photo, at most 10 MB */
  fileBase64: string;
}

export const truckingHaulierCertificateAdd = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/hauliers/:customerId/certificates", bodyLimit: 15 * 1024 * 1024 },
  async ({ customerId, ...input }: HaulierCertificateRequest): Promise<TruckingHaulierResponse> => {
    const { userID, companyID } = requireRole();
    return { haulier: await haulierService.addCertificate(companyID, userID, customerId, input) };
  },
);

export const truckingHaulierCertificateFile = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/hauliers/:customerId/certificates/:certificateId/file" },
  async ({ customerId, certificateId }: { customerId: string; certificateId: string }): Promise<FileDownload> => {
    const { companyID } = requireRole();
    return haulierService.certificateFile(companyID, customerId, certificateId);
  },
);

interface HaulierApproveRequest {
  customerId: string;
  /** The profile's version read: an approval of values changed meanwhile is refused */
  version: number;
}

// Manager: approves the profile as it is typed now, once each certificate it needs is on file.
export const truckingHaulierApprove = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/hauliers/:customerId/approve" },
  async ({ customerId, version }: HaulierApproveRequest): Promise<TruckingHaulierResponse> => {
    const { userID, companyID, role } = requireRole("superadmin", "admin", "manager");
    return { haulier: await haulierService.approve(companyID, userID, role, customerId, version) };
  },
);

interface HaulierApprovalCheckRequest {
  customerId: string;
}

interface HaulierApprovalCheckResponse {
  /** Why the caller may not approve the haulier because they prepared it since its last approval (four eyes); null when they may */
  selfApproval: string | null;
}

// Manager: whether the caller prepared the haulier's profile since its last approval - the Approve button says so
// (a superadmin may approve all the same).
export const truckingHaulierApprovalCheck = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/hauliers/:customerId/approval-check" },
  async ({ customerId }: HaulierApprovalCheckRequest): Promise<HaulierApprovalCheckResponse> => {
    const { userID, companyID, role } = requireRole("superadmin", "admin", "manager");
    return { selfApproval: await haulierService.selfApprovalCheck(companyID, userID, role, customerId) };
  },
);

interface HaulierVatCheckRequest {
  customerId: string;
}

// Manager: reads the Czech VAT register for the haulier now (Owl Council 3, D14 (b)) - unreliable or not, and its
// published accounts - written as a save of its terms in the Customer Database; answered with the haulier as it is now.
export const truckingHaulierVatCheck = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/hauliers/:customerId/vat-check" },
  async ({ customerId }: HaulierVatCheckRequest): Promise<TruckingHaulierVatCheckResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    // What the check did is answered with the haulier (Test Council S7-09): "checked" only when something was written.
    const check = await checkHaulierVatNow(actor, customerId);
    return { haulier: await haulierService.get(actor.companyID, customerId), check };
  },
);

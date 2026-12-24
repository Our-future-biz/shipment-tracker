import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { CollectionFreightMode, CollectionTariffVersionDetail } from "../interfaces/interfaces";
import { collectionTariffService } from "../services/collectionTariff.service";

interface CollectionUploadRequest {
  /** The haulier's Customer Database id */
  supplierCustomerId: string & MaxLen<36>;
  /** The tariff the file is a new version of; a new tariff of the haulier when left out */
  tariffId?: string & MaxLen<36>;
  /** A new tariff's freight, at least one; ignored for a new version */
  freightModes?: CollectionFreightMode[] & MaxLen<2>;
  /** Cut to 200 characters. MaxLen counts bytes, and a letter with a diacritic is two. */
  fileName: string & MinLen<1> & MaxLen<1000>;
  /** The .xlsx or .csv file, base64; at most 10 MB */
  fileBase64: string & MinLen<1>;
  /** Upload although the same file is already there (the first try is refused, naming the version) */
  allowSameFile?: boolean;
}

interface CollectionUploadResponse {
  version: CollectionTariffVersionDetail;
}

// Reads a haulier's tariff file into a new draft (manager): the AI reads where each part is, the
// code every figure, the checks list what looks wrong. Nothing prices with it until it is approved.
export const collectionUpload = api(
  // 30 MiB: a 10 MB file is ~13.4 MB as base64; one somewhat over still gets the service's own refusal.
  { expose: true, auth: true, method: "POST", path: "/tariffs/collections/upload", bodyLimit: 30 * 1024 * 1024 },
  async (req: CollectionUploadRequest): Promise<CollectionUploadResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return { version: await collectionTariffService.upload(actor, req) };
  },
);

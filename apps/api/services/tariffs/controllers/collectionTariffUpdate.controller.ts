import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { CollectionFreightMode } from "../interfaces/interfaces";
import { collectionTariffService, type CollectionTariffFields } from "../services/collectionTariff.service";

interface CollectionTariffUpdateRequest {
  tariffId: string;
  /** Kept to 200 characters. MaxLen counts bytes, and a letter with a diacritic is two. */
  name: string & MinLen<1> & MaxLen<800>;
  /** At least one */
  freightModes: CollectionFreightMode[] & MaxLen<2>;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Changes a tariff's name and what it collects and delivers (manager).
export const collectionTariffUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/tariffs/collections/tariffs/:tariffId" },
  async ({ tariffId, seenAt, ...fields }: CollectionTariffUpdateRequest): Promise<CollectionTariffFields> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return collectionTariffService.update(actor, tariffId, fields, seenAt);
  },
);

import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { RailDirection } from "../interfaces/interfaces";
import { oceanTariffService, type OceanTariffFields } from "../services/oceanTariff.service";

interface OceanTariffUpdateRequest {
  tariffId: string;
  /** Kept to 200 characters. MaxLen counts bytes, and a letter with a diacritic is two. */
  name: string & MinLen<1> & MaxLen<800>;
  /** Import, export or both */
  directions: RailDirection[] & MaxLen<2>;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

// Changes a tariff's name and import / export (manager).
export const oceanTariffUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/tariffs/ocean/tariffs/:tariffId" },
  async ({ tariffId, seenAt, ...fields }: OceanTariffUpdateRequest): Promise<OceanTariffFields> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return oceanTariffService.update(actor, tariffId, fields, seenAt);
  },
);

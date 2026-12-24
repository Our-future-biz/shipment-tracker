import { api } from "encore.dev/api";
import type { MaxLen, MinLen } from "encore.dev/validate";
import { requireRole } from "../../../lib/rbac";
import type { RailDirection, TariffPortCode } from "../interfaces/interfaces";
import { railTariffService } from "../services/railTariff.service";

interface RailTariffUpdateRequest {
  tariffId: string;
  /** Kept to 200 characters. MaxLen counts bytes, and a letter with a diacritic is two. */
  name: string & MinLen<1> & MaxLen<800>;
  /** At least one */
  ports: TariffPortCode[] & MaxLen<10>;
  /** Import, export or both */
  directions: RailDirection[] & MaxLen<2>;
  /** The updatedAt the page showed: refused when it changed since */
  seenAt?: string & MaxLen<40>;
}

interface RailTariffUpdateResponse {
  id: string;
  name: string;
  ports: TariffPortCode[];
  directions: RailDirection[];
}

// Changes a tariff (manager): its name, e.g. the one the AI suggested, the ports it is for and
// whether it is import, export or both.
export const railTariffUpdate = api(
  { expose: true, auth: true, method: "PATCH", path: "/tariffs/rail/tariffs/:tariffId" },
  async ({ tariffId, seenAt, ...fields }: RailTariffUpdateRequest): Promise<RailTariffUpdateResponse> => {
    const actor = requireRole("superadmin", "admin", "manager");
    return railTariffService.update(actor, tariffId, fields, seenAt);
  },
);

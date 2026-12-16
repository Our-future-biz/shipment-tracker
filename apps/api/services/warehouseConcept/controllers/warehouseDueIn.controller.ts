import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { dueInService } from "../services/dueIn.service";
import type { DueInResponse } from "../interfaces/gate.interfaces";

// The jobs due at the warehouse that are not positions yet, to bring in ahead of the cargo. The people who may
// import; the floor account is kept out by the service guard.
export const warehouseDueIn = api(
  { expose: true, auth: true, method: "GET", path: "/warehouse-concept/due-in" },
  async (): Promise<DueInResponse> => {
    const { companyID } = requireRole("superadmin", "admin", "manager", "user");
    return dueInService.dueIn(companyID);
  },
);

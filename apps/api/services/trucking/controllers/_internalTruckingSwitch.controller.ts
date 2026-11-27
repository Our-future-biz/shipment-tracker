import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { truckingSwitchService, type TruckingAccess } from "../services/truckingSwitch.service";

// Internal only (other services, for their own screens - Accounts Payable, the Customer Database, Shipments,
// Sales): the caller's company's switch, and whether the caller works in Trucking (Owl Council 3, T6).
export const _internalTruckingSwitchState = api(
  { expose: false, auth: true, method: "POST", path: "/internal/trucking/switch-state" },
  async (): Promise<TruckingAccess> => {
    const { userID, companyID, role } = getAuthData()!;
    return truckingSwitchService.access({ userID, companyID, role });
  },
);

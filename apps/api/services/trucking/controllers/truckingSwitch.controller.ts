import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { truckingSwitchService, type TruckingAccess, type TruckingSwitchItem } from "../services/truckingSwitch.service";

// The company switch (Owl Council 3, T6 · D5): whether the company works in Trucking, from which day, and who is
// on its pilot desk, with the history of its changes. Read by everyone who reaches the module; set by a superadmin
// only (for the company they work as).
export const truckingSwitchGet = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/switch" },
  async (): Promise<{ switch: TruckingSwitchItem }> => {
    return { switch: await truckingSwitchService.get(getAuthData()!.companyID) };
  },
);

interface TruckingSwitchSetRequest {
  /** off | on */
  mode: string;
  /** YYYY-MM-DD (Prague day) from which the company works in Trucking; empty = from now. */
  cutoverDay?: string;
  /** The pilot people (user ids); empty = every admin, manager and user of the company - then `everyone` must say so. */
  pilotUserIds?: string[] & MaxLen<30>;
  /** On with nobody named: yes, the whole company (Test Council S13-02: never an empty list left by accident). */
  everyone?: boolean;
  /** Who of them does the finance work: haulier invoices, approvals above 50,000 CZK, Mark paid, the Pohoda export (Test Council X-Q2). */
  financeUserIds?: string[] & MaxLen<30>;
  /** Why, kept with the change. */
  note?: string & MaxLen<500>;
}

export const truckingSwitchSet = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/switch" },
  async (req: TruckingSwitchSetRequest): Promise<{ switch: TruckingSwitchItem }> => {
    const { companyID, userID, role } = getAuthData()!;
    return { switch: await truckingSwitchService.set(companyID, userID, role, req) };
  },
);

/**
 * What the signed-in person may do with Trucking (the menu, the module's pages): answered for everybody signed in,
 * so it stands outside the module's guard (encore.service.ts lets this one path through).
 */
export const truckingAccess = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/access" },
  async (): Promise<TruckingAccess> => {
    const { userID, companyID, role } = getAuthData()!;
    return truckingSwitchService.access({ userID, companyID, role });
  },
);

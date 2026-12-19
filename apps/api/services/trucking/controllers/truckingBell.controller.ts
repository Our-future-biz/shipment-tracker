import { api } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import { truckingBellService } from "../services/truckingBell.service";
import type { TruckingBellNotice } from "../interfaces/interfaces";

// The Trucking bell (Owl Council 3, M7): the transport orders the haulier rejected, or has not
// confirmed by 14:00 the working day before the pick-up - the user's own, or every one for a manager.
export const truckingBell = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/bell" },
  async (): Promise<{ notices: TruckingBellNotice[] }> => {
    return { notices: await truckingBellService.notices(requireRole()) };
  },
);

interface TruckingBellReadRequest {
  /** "tripId:kind" of the lines seen */
  ids: string[];
}

export const truckingBellRead = api(
  { expose: true, auth: true, method: "POST", path: "/trucking/bell/read" },
  async ({ ids }: TruckingBellReadRequest): Promise<void> => {
    await truckingBellService.markRead(requireRole(), ids);
  },
);

// The mobile the user gives the hauliers: printed on the transport order with their name and
// e-mail (M7). Our user accounts have no phone number, so Trucking keeps it per user.
export const truckingMyContact = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/me/contact" },
  async (): Promise<TruckingMyContactResponse> => {
    return { mobile: await truckingBellService.myMobile(requireRole()) };
  },
);

interface TruckingMyContactRequest {
  /** "+420 777 123 456"; "" takes it off */
  mobile: string;
}

interface TruckingMyContactResponse {
  mobile: string;
}

export const truckingMyContactSave = api(
  { expose: true, auth: true, method: "PUT", path: "/trucking/me/contact" },
  async ({ mobile }: TruckingMyContactRequest): Promise<TruckingMyContactResponse> => {
    return { mobile: await truckingBellService.setMyMobile(requireRole(), mobile) };
  },
);

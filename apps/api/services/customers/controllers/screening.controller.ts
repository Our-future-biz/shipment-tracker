import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { screeningService } from "../services/screening.service";
import type { CustomerItem, ScreeningEntry } from "../interfaces/interfaces";

interface ScreeningRecordRequest {
  id: string;
  /** "clear", "possible_match" or "match". */
  result: string & MaxLen<20>;
  /** The lists it was checked against: "EU, UN, OFAC". */
  lists: string & MaxLen<800>; // bytes; the service counts the characters
  /** Who or what matched; why it is clear after a match. */
  note?: string & MaxLen<2000>; // bytes; the service counts the characters
}

// Records a sanctions screening of the company (Owl Council 2, C9): everyone may; setting a company
// back to clear after a match is a manager's. Who and when come from the login and the server's clock.
export const screeningRecord = api(
  { expose: true, auth: true, method: "POST", path: "/customers/:id/screening" },
  async ({ id, result, lists, note }: ScreeningRecordRequest): Promise<{ customer: CustomerItem }> => {
    const actor = getAuthData()!;
    return { customer: await screeningService.record(actor.companyID, id, { userID: actor.userID, role: actor.role }, { result, lists, note }) };
  },
);

// Every screening of the company, newest first.
export const screeningHistory = api(
  { expose: true, auth: true, method: "GET", path: "/customers/:id/screening/history" },
  async ({ id }: { id: string }): Promise<{ data: ScreeningEntry[] }> => {
    return { data: await screeningService.history(getAuthData()!.companyID, id) };
  },
);

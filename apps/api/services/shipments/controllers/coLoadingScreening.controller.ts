import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import type { SailingScreening, ShipmentsScreening } from "../lib/coLoadingScreening";
import { coLoadingPartyScreeningService } from "../services/coLoadingPartyScreening.service";
import { coLoadingSailingService } from "../services/coLoadingSailing.service";

interface TypedScreeningRecordRequest {
  id: string;
  /** The party's name as it is typed on the sailing's shipments (no Customer Database company picked). */
  name: string & MaxLen<300>;
  /** "clear", "possible_match" or "match". */
  result: string & MaxLen<20>;
  /** The lists it was checked against: "EU, UN, OFAC". */
  lists: string & MaxLen<200>;
  /** Who or what matched; why it is clear after a match. */
  note?: string & MaxLen<500>;
}

// Records a sanctions screening of a party typed by hand on the sailing's shipments, on its Screening
// card (Test Council S2-Q3): kept with each shipment of the sailing that carries the name, and counted
// on the sailing's marks as a company's screening is. Everyone may; setting a party that matched back
// to clear is a manager's, with the reason. Who and when come from the login and the server's clock.
// Answers with the sailing's screening as it now stands.
export const coLoadingSailingScreeningRecord = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/sailings/:id/screening" },
  async ({ id, name, result, lists, note }: TypedScreeningRecordRequest): Promise<SailingScreening> => {
    const actor = getAuthData()!;
    await coLoadingPartyScreeningService.recordTyped(id, actor.companyID, { userID: actor.userID, role: actor.role }, { name, result, lists, note });
    return coLoadingSailingService.screening(id, actor.companyID);
  },
);

// The sanctions screening of these shipments' parties (Test Council S2-Q2): beside each shipment Link
// shipments offers, before it goes in a box, and on a shipment's own page. For everyone: no money.
export const coLoadingShipmentsScreening = api(
  { expose: true, auth: true, method: "POST", path: "/co-loading/screening-of-shipments" },
  async ({ shipmentIds }: { shipmentIds: string[] & MaxLen<200> }): Promise<ShipmentsScreening> => {
    return coLoadingPartyScreeningService.ofShipments(shipmentIds, getAuthData()!.companyID);
  },
);

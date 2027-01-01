import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { CALL_NOTE_MAX, callLogText, type FillerCalled } from "../lib/coLoadingFillers";
import { userNameOf } from "../lib/userName";
import { coLoadingFillerCallRepository as repo } from "../repositories/coLoadingFillerCall.repository";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";

// The calls to a service's customers who were not seen for four weeks (Council Outlay 19, S9). For everyone.
class CoLoadingFillerCallService {
  /**
   * Records that the customer was called: beside its name on the service, and as a call in its own Communication log. The
   * first stands when the second fails - `logged` false - so nobody calls twice for it. Only for a customer on the list as
   * not seen: one who has booked meanwhile is not called for having gone.
   */
  async called(serviceId: string, input: { customerId: string; note: string }, actor: { userID: string; companyID: string }): Promise<FillerCalled> {
    const note = input.note.trim();
    if (note.length > CALL_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${CALL_NOTE_MAX} characters.`);
    const service = await coLoadingServiceService.get(serviceId, actor.companyID);
    const before = await coLoadingSailingService.fillers(serviceId, actor.companyID);
    const customer = before.customers.find((c) => c.customerId !== null && c.customerId === input.customerId.toLowerCase());
    if (!customer?.customerId || !customer.notSeen) throw APIError.failedPrecondition("This customer is not on the list of those not seen any more. Nothing was recorded: read the list again.");
    await repo.add(actor.companyID, { serviceId, customerId: customer.customerId, note, calledById: actor.userID, calledByName: await userNameOf(actor.userID) });
    let logged = true;
    try {
      await customers._internalNoteFromShipment({ customerId: customer.customerId, type: "Call", content: callLogText(service.name, customer.lastDeparture, note) });
    } catch (err) {
      logged = false;
      log.warn(err, "Co-Loading: a call did not reach the customer's Communication log", { serviceId, customerId: customer.customerId });
    }
    return { ...(await coLoadingSailingService.fillers(serviceId, actor.companyID)), logged };
  }
}

export const coLoadingFillerCallService = new CoLoadingFillerCallService();

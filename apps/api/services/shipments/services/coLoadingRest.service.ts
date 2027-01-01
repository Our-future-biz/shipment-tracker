import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { boxFigures } from "../lib/boxUtilization";
import { restOf, restProblem, restWords } from "../lib/coLoadingRest";
import { userNameOf } from "../lib/userName";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { nameOf } from "./coLoadingRollShared";
import { coLoadingServiceService } from "./coLoadingService.service";

/** What is said of a rest, and when the page showed it was said last (null: open), so a colleague's word is not written over unseen. */
export interface RestAsked {
  decision: string;
  toSailingId?: string;
  note?: string;
  seenAt: string | null;
}

// Where the rest of a shipment loaded in part went (Council Outlay 19, W4): anyone in the company says it, as they mark it
// loaded; not while the service is closed. A note beside the box: nothing is counted, moved or invoiced by it.
class CoLoadingRestService {
  async say(sailingId: string, shipmentId: string, asked: RestAsked, actor: { userID: string; companyID: string }): Promise<void> {
    const note = asked.decision === "" ? "" : (asked.note ?? "").trim();
    const problem = restProblem(asked.decision, asked.toSailingId, note);
    if (problem) throw APIError.invalidArgument(problem);
    const sailing = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const toSailingId = asked.decision === "sailing" ? asked.toSailingId!.toLowerCase() : null;
    if (toSailingId !== null && (!isUuid(toSailingId) || toSailingId === sailing.id)) throw APIError.invalidArgument("Pick another sailing for the rest.");
    const own = isUuid(shipmentId) ? (await repo.boxShipments(sailing.id, actor.companyID)).find((s) => s.id === shipmentId.toLowerCase()) : undefined;
    if (!own) throw APIError.notFound("The shipment is not on this sailing.");
    const colli = boxFigures(own).colli;
    // What the page shows of it: open again once the sailing it was to go on is gone, whatever was said before.
    const shown = restOf({ ...own.rest, loadState: own.loadState, loadedColli: own.loadedColli }, colli);
    const meanwhile = (who: string) => APIError.aborted(`${who || "A colleague"} said where the rest went meanwhile. Nothing was saved: read the list again.`);
    if (shown && shown.at !== asked.seenAt) throw meanwhile(shown.byName);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const kept = await repo.setRest(sailing.id, own.id, actor.companyID, { decision: asked.decision, toSailingId, note }, by, (link, _from, to) => {
      const rest = restOf(link, colli);
      if (!rest) throw APIError.failedPrecondition(`${own.jobNumber} is not marked as loaded in part any more. Nothing was saved: read the list again.`);
      if (link.restAt?.getTime() !== own.rest?.restAt?.getTime()) throw meanwhile(link.restByName);
      if (toSailingId !== null && (!to || to.serviceId !== sailing.serviceId)) throw APIError.failedPrecondition("That sailing is not one of this service any more: pick another one.");
      return restWords(own.jobNumber, rest.colli, asked.decision, to ? nameOf(to) : "", note);
    });
    if (!kept) throw APIError.notFound("The shipment is not on this sailing.");
  }
}

export const coLoadingRestService = new CoLoadingRestService();

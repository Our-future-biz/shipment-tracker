import { APIError } from "encore.dev/api";
import { inTx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { appendEvent } from "../repositories/event.repository";
import type { ConsignmentDetail } from "../interfaces/interfaces";
import type { AvizaceTemplate } from "../interfaces/avizace.interfaces";
import type { Actor } from "../../../lib/rbac";
import { AVIZACE_CHANNEL_WORD, avizaceTemplate, cleanAvizace, type AvizaceInput } from "../lib/avizaceRules";
import { windowText } from "../lib/truckingDocs";
import { userName } from "../lib/users";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import { CONSIGNMENT_CONFLICT, consignmentService, owed } from "./consignment.service";
import { deliverDue } from "./truckingOutbox.service";

// Avizace (announcing a delivery to the consignee): e-mail sending is off, so the app prepares the
// text (Czech and English) to copy, and staff record how and when they told the consignee. A
// delivery run / FTL trip warns while a delivery on it needs one and none is recorded.

class AvizaceService {
  /** Any user: the text to copy. */
  async template(actor: Actor, id: string): Promise<AvizaceTemplate> {
    const { c } = await consignmentService.load(actor.companyID, id);
    return avizaceTemplate(c);
  }

  /** Any user: records the avizace given (a later record replaces it; the event of each stays). */
  async record(actor: Actor, id: string, input: AvizaceInput): Promise<ConsignmentDetail> {
    const { c } = await consignmentService.load(actor.companyID, id);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    const by = await userName(actor.userID);
    const avizace = cleanAvizace(input, new Date(), by);
    await inTx(async (tx) => {
      const row = await consignmentRepository.update(tx, actor.companyID, c.id, { avizace }, { version: c.version, live: true });
      if (!row) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      // A window agreed with the consignee is what the order prints as the unload-by: one agreed after
      // the order went out is a change of the order - before the pick-up the haulier gets it again
      // (Test Council S8-04: the driver held "by 2 Dec", came at 07:00 and waited for a 10:00 window).
      const windowMoved = (avizace.agreedFrom ?? null) !== (c.avizace?.agreedFrom ?? null) || (avizace.agreedTo ?? null) !== (c.avizace?.agreedTo ?? null);
      const sendAgain = windowMoved && (await consignmentService.orderChangedInTx(tx, actor, row, ["deliveryWindow"]));
      // The agreed window in Prague time ("7 Nov 2026, 08:00–10:00"), as the transport order prints it.
      const agreed = windowText(avizace.agreedFrom, avizace.agreedTo);
      const window = agreed ? `, window ${agreed}` : "";
      await appendEvent(tx, actor.companyID, {
        kind: "avizace_recorded",
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { avizace: { before: c.avizace, after: avizace } },
          // "Delivery notice", as the screens say it (mock test S21-094); events saved before keep their text.
          summary: `Delivery notice given by ${AVIZACE_CHANNEL_WORD[avizace.channel]} to ${avizace.contact}${window}${sendAgain ? "; the transport order is to be sent again" : ""}`,
        },
      });
      // The job's timeline is told how and for when, not whom: Trucking keeps who was told and clears it
      // after 12 months, the job's note would keep the name for good (Test Council S10-09).
      await truckingOutboxRepository.enqueue(tx, actor.companyID, [owed(actor, c, "delivery_advice", { at: avizace.at, text: `By ${AVIZACE_CHANNEL_WORD[avizace.channel]}${window}` })]);
    });
    // At once, as Trucking's other steps: the job's Tracking tells of the notice when it was given, not a minute later.
    await deliverDue(c.id);
    return consignmentService.get(actor, id);
  }
}

export const avizaceService = new AvizaceService();

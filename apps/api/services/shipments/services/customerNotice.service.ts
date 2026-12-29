import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { assertMaxChars } from "../../../lib/textLength";
import { LOGGED_NOTICE_KINDS, NOTICE_KINDS, TICK_NOTICES, noticeTaskOf, communicationLogText, datesToTell, isNoticeChannel, isNoticeDay, isNoticeKind, noteTypeOf, type NoticeChannel, type NoticeDates, type NoticeKind } from "../lib/customerNotice";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentCustomerNoticeRepository } from "../repositories/shipmentCustomerNotice.repository";
import { shipmentTaskRepository } from "../repositories/shipmentTask.repository";
import type { ShipmentCustomerNoticeRecord } from "../schemas/shipmentCustomerNotice.schema";
import type { ShipmentRecord } from "../schemas/shipment.schema";

export interface CustomerNoticeInput {
  kind: string;
  channel: string;
  toldTo?: string;
  subject?: string;
  note?: string;
  /** The checklist tick this notice comes with. */
  taskKey?: string;
  /** The dates the message gave, as the person had them before them; left out: the job's dates now. */
  dates?: NoticeDates;
}

class CustomerNoticeService {
  /**
   * Somebody says the customer was told. Their word is what is recorded, as "Mark as sent" is for
   * a quote: the message itself goes out from their own mail program or by phone. The notice keeps
   * a copy of the dates told, which is what later moves are measured against: the ones the message was
   * written with, not the job's own at this moment - a colleague may have moved one since, and the
   * customer does not know that one (Shipments faults of 28 Dec 2026, no. 31). `notLogged`: the job
   * whose notice did not reach the customer's Communication log, so the screen can say it.
   */
  async record(shipmentId: string, companyId: string, userId: string, input: CustomerNoticeInput): Promise<ShipmentCustomerNoticeRecord & { notLogged?: string }> {
    const shipment = await shipmentRepository.getByIdForCompany(shipmentId, companyId);
    if (!shipment) throw APIError.notFound("Shipment not found");
    if (!isNoticeKind(input.kind)) throw APIError.invalidArgument(`"${input.kind}" is no kind of notice`);
    if (!isNoticeChannel(input.channel)) throw APIError.invalidArgument("Say how the customer was told");
    if (input.taskKey !== undefined && TICK_NOTICES[input.taskKey] !== input.kind) throw APIError.invalidArgument("That task doesn't go with this notice");

    const toldTo = (input.toldTo ?? "").trim();
    const subject = (input.subject ?? "").trim();
    const note = (input.note ?? "").trim();
    assertMaxChars(toldTo, 500, "Who was told");
    assertMaxChars(subject, 500, "The subject");
    assertMaxChars(note, 1000, "The note");
    const dates = input.dates ?? datesToTell(shipment);
    if (Object.values(dates).some((day) => day !== null && !isNoticeDay(day))) throw APIError.invalidArgument("A date told to the customer is no date");
    const row = await shipmentCustomerNoticeRepository.createForCompany(companyId, {
      shipmentId,
      kind: input.kind,
      channel: input.channel,
      toldTo,
      subject,
      note,
      etaPod: dates.etaPod,
      etaWarehouse: dates.etaWarehouse,
      plannedDelivery: dates.plannedDelivery,
      toldById: userId,
    });
    const taskKey = input.taskKey ?? noticeTaskOf(shipment.tradeDirection, input.kind);
    if (taskKey) await shipmentTaskRepository.upsert(shipmentId, companyId, taskKey, true, userId);
    const logged = await this.logWithCustomer(shipment, input.kind, input.channel, toldTo, dates);
    return logged ? row : { ...row, notLogged: shipment.jobNumber || "A shipment with no number yet" };
  }

  // Sales' "Last contact" becomes true for what matters to them (D13). The notice stands either way:
  // a Customer Database that can't be reached must not make the user tell the customer twice. False: it should be in the log and is not.
  private async logWithCustomer(shipment: ShipmentRecord, kind: NoticeKind, channel: NoticeChannel, toldTo: string, dates: NoticeDates): Promise<boolean> {
    if (!shipment.customerId || !LOGGED_NOTICE_KINDS.has(kind)) return true;
    try {
      await customers._internalNoteFromShipment({
        customerId: shipment.customerId,
        type: noteTypeOf(channel),
        content: communicationLogText(kind, shipment.jobNumber, toldTo, dates),
      });
      return true;
    } catch (err) {
      log.warn(err, `tracking: "${NOTICE_KINDS[kind]}" did not reach the Communication log`, { shipmentId: shipment.id });
      return false;
    }
  }
}

export const customerNoticeService = new CustomerNoticeService();

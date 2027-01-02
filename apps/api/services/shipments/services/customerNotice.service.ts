import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { assertMaxChars } from "../../../lib/textLength";
import { LOGGED_NOTICE_KINDS, NOTICE_KINDS, TICK_NOTICES, noticeTaskOf, communicationLogText, datesInMessageOf, datesToTell, isNoticeChannel, isNoticeDay, isNoticeKind, noteTypeOf, toldWhen, type NoticeChannel, type NoticeDates, type NoticeKind } from "../lib/customerNotice";
import { isSailingNoticeKind, sameThingSince } from "../lib/coLoadingNotices";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { userNamesOf } from "../lib/userName";
import { coLoadingLogRepository } from "../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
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
  /** Which of those dates were in the message, for the Communication log; left out: all of them. */
  datesInMessage?: (keyof NoticeDates)[];
  /** Who was told: the customer, or - for an overseas agent's shipment - its consignee (Council Outlay 17, D19). Left out: the customer. */
  party?: string;
  /** The company's name as the page showed it: another one on the shipment by now was told nothing. Left out: not asked. */
  shownTo?: string;
  /** The notice the person was shown as telling the same already, "" for none: another one by now refuses it. Left out: nothing is asked. */
  seenTold?: string;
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

    const party = input.party ?? "customer";
    if (party !== "customer" && party !== "consignee") throw APIError.invalidArgument("Say whether the customer or the consignee was told");
    if (party === "consignee" && !shipment.consigneeId) throw APIError.failedPrecondition(`${shipment.jobNumber}: its consignee is not linked to the Customer Database, so the notice can't be recorded as told to them`);

    // With nobody named the record says which company was told: the customer on the shipment may be another one later.
    const named = (input.toldTo ?? "").trim();
    const company = party === "consignee" ? shipment.consignee : shipment.customer;
    if (input.shownTo !== undefined && input.shownTo.trim() !== company.trim()) {
      throw APIError.failedPrecondition(`${shipment.jobNumber}: its ${party} is ${company.trim() || "empty"} now, not ${input.shownTo.trim() || "empty"}. Look at who is to be told first`);
    }
    const toldTo = named || company.trim().split(/\r?\n/)[0]!.trim().slice(0, 500);
    const subject = (input.subject ?? "").trim();
    const note = (input.note ?? "").trim();
    assertMaxChars(toldTo, 500, "Who was told");
    assertMaxChars(subject, 500, "The subject");
    assertMaxChars(note, 1000, "The note");
    const dates = input.dates ?? datesToTell(shipment);
    if (Object.values(dates).some((day) => day !== null && !isNoticeDay(day))) throw APIError.invalidArgument("A date told to the customer is no date");
    if (input.kind === "sailed") await this.assertSailed(shipmentId, companyId);
    const notice = {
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
    };
    const row = input.seenTold === undefined ? await shipmentCustomerNoticeRepository.createForCompany(companyId, notice) : await this.writeUnlessTold(companyId, { ...notice, kind: input.kind }, input.seenTold);
    const taskKey = input.taskKey ?? noticeTaskOf(shipment.tradeDirection, input.kind);
    if (taskKey) await shipmentTaskRepository.upsert(shipmentId, companyId, taskKey, true, userId);
    const logged = await this.logWithCustomer(shipment, party === "consignee" ? shipment.consigneeId : shipment.customerId, input.kind, input.channel, named || (party === "consignee" ? toldTo : ""), datesInMessageOf(dates, input.datesInMessage));
    return logged ? row : { ...row, notLogged: shipment.jobNumber || "A shipment with no number yet" };
  }

  // Nobody is told that a sailing has sailed before it has, as on the sailing's own Customers to tell (coLoadingNotices.service). On no sailing, there is no stage to go by.
  private async assertSailed(shipmentId: string, companyId: string): Promise<void> {
    const sailing = await coLoadingSailingRepository.sailingOfShipment(shipmentId, companyId);
    if (!sailing) return;
    const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
    if (!stageHasLeft(sailing.stage)) throw APIError.failedPrecondition(`This shipment is on ${name}, which is not set to Departed yet: set the sailing's stage first.`);
    // Left behind, it did not sail with the box: Customers to tell does not list it as sailed either.
    if (await coLoadingSailingRepository.isShortShipped(shipmentId, companyId))
      throw APIError.failedPrecondition(`This shipment is marked Short-shipped on ${name}: it did not sail with it. If it did, mark it Loaded on the sailing first; if it goes on another sailing, move it there.`);
  }

  /**
   * Writes the notice, or refuses it saying who told the customer the same already and when: of the same kind and - for
   * "sailed" and "rolled" - since the shipment is on its sailing, or since its last move (lib/coLoadingNotices
   * sameThingSince), of any other kind with the same dates - and so of "rolled" on a shipment no sailing moved: its master
   * job has a new schedule, and a second one is news again. The refusal names that notice (`alreadyTold`); recorded again with it as `seenTold`, it is written.
   */
  private async writeUnlessTold(companyId: string, notice: Parameters<typeof shipmentCustomerNoticeRepository.createUnlessTold>[1] & { kind: NoticeKind }, seenTold: string): Promise<ShipmentCustomerNoticeRecord> {
    const since = isSailingNoticeKind(notice.kind) ? sameThingSince(notice.kind, await coLoadingLogRepository.standingLinks([notice.shipmentId], companyId)) : null;
    const byDates = !isSailingNoticeKind(notice.kind) || notice.kind === "dates_changed" || (notice.kind === "rolled" && since === null);
    const written = await shipmentCustomerNoticeRepository.createUnlessTold(companyId, notice, since, seenTold, byDates);
    if (!written) throw APIError.notFound("Shipment not found");
    if ("row" in written) return written.row;
    const { told } = written;
    const by = (await userNamesOf([told.toldById])).get(told.toldById ?? "");
    throw APIError.aborted(
      `${by || "Somebody"} already told the customer this (${NOTICE_KINDS[notice.kind]}) on ${toldWhen(told.createdAt)}. Nothing was recorded now: record it again if you told them once more.`,
    ).withDetails({ alreadyTold: { id: told.id } });
  }

  // Sales' "Last contact" becomes true for what matters to them (D13). The notice stands either way:
  // a Customer Database that can't be reached must not make the user tell the customer twice. False: it should be in the log and is not.
  private async logWithCustomer(shipment: ShipmentRecord, customerId: string | null, kind: NoticeKind, channel: NoticeChannel, toldTo: string, dates: NoticeDates): Promise<boolean> {
    if (!customerId || !LOGGED_NOTICE_KINDS.has(kind)) return true;
    try {
      await customers._internalNoteFromShipment({
        customerId,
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

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { SailingCustomerNotices } from "../interfaces/interfaces";
import { isNoticeChannel, noteTypeOf } from "../lib/customerNotice";
import { changedSinceSeen, customerLists, isSailingNoticeKind, NOTICE_KINDS_READ, NOTICE_NOTE_MAX, noticeSubject, recordRefusal, rowsOfKind, type CustomerLists, type SeenRow } from "../lib/coLoadingNotices";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { userNamesOf } from "../lib/userName";
import { coLoadingLogRepository as logRepo } from "../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository as sailingRepo } from "../repositories/coLoadingSailing.repository";
import { shipmentCustomerNoticeRepository as noticeRepo } from "../repositories/shipmentCustomerNotice.repository";

// A Co-Loading sailing's customer notices (Council Outlay 14, C6): which customers were told that
// their cargo sailed, was rolled to a later sailing or left behind, or that its dates moved, and the recording of that for
// several shipments together. Each is the shipment's own customer notice (the record
// customerNotice.service keeps), so it stands on the shipment's Tracking tab too. For everyone; the
// app sends nothing.
class CoLoadingNoticesService {
  private async sailing(id: string, companyId: string) {
    const row = await sailingRepo.get(id, companyId);
    if (!row) throw APIError.notFound("Sailing not found");
    return row;
  }

  /**
   * The lists as they stand; the id of each shipment's latest notice of each kind, which a recording judged on this read
   * hands on (shipmentCustomerNotice.repository createForShipments); and the sailing's links they were read from.
   */
  private async read(sailing: { id: string; stage: string; departureDate: string | null }, companyId: string): Promise<{ lists: CustomerLists; hasSailed: boolean; latest: (kind: string) => Map<string, string>; links: { shipmentId: string; jobNumber: string }[] }> {
    const [stored, changes] = await Promise.all([logRepo.noticeLinks(sailing.id, companyId), logRepo.departureChangesOf([sailing.id], companyId)]);
    const links = stored.map((l) => ({ ...l, movedTo: [l.movedToVessel, l.movedToVoyage].filter(Boolean).join(" ") }));
    const notices = await noticeRepo.ofKinds([...new Set(links.map((l) => l.shipmentId))], NOTICE_KINDS_READ, companyId);
    const names = await userNamesOf(notices.map((n) => n.toldById));
    const told = notices.map((n) => ({ shipmentId: n.shipmentId, kind: n.kind, toldAt: n.createdAt, toldByName: n.toldById ? (names.get(n.toldById) ?? "") : "", channel: n.channel, etaPod: n.etaPod, subject: n.subject }));
    // Nobody is told a sailing has sailed before it has: the list opens with the stage Departed.
    const hasSailed = stageHasLeft(sailing.stage);
    return {
      lists: customerLists(links, told, { departureDate: sailing.departureDate, hasSailed, changes }, CANCELLED_STATUS),
      hasSailed,
      // The latest first (ofKinds): the first of each shipment is its latest.
      latest: (kind) => new Map(notices.filter((n) => n.kind === kind).reverse().map((n) => [n.shipmentId, n.id])),
      links,
    };
  }

  async list(id: string, companyId: string): Promise<SailingCustomerNotices> {
    const { lists, hasSailed } = await this.read(await this.sailing(id, companyId), companyId);
    return { hasSailed, ...lists };
  }

  /**
   * Records that the customers of these shipments were told, one notice on each shipment, all
   * together or none. All are checked first; a shipment already told it sailed is told again without
   * harm - the latest word stands - but with `seen`, what the list showed, only by somebody who saw
   * that (changedSinceSeen). One already told it was rolled since that move, left behind since that mark, or of the dates as
   * they are, is not recorded again: a double click or a retry after a timeout would put a second notice on the shipment and a
   * second entry in the customer's Communication log (Test Council S1-12). Two recordings at the
   * same moment take turns on the shipments' rows, and the second writes nothing on a shipment told
   * since it read the list: no kind is written twice, nor the Communication log.
   */
  async record(id: string, input: { kind: string; shipmentIds: string[]; channel: string; note?: string; seen?: SeenRow[] }, actor: { userID: string; companyID: string }): Promise<SailingCustomerNotices> {
    if (!isSailingNoticeKind(input.kind)) throw APIError.invalidArgument("Say what the customers were told: that the cargo sailed, was rolled or left behind, or that the dates changed.");
    if (!isNoticeChannel(input.channel)) throw APIError.invalidArgument("Say how the customers were told.");
    const note = (input.note ?? "").trim();
    if (note.length > NOTICE_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${NOTICE_NOTE_MAX} characters.`);
    const sailing = await this.sailing(id, actor.companyID);
    const { lists, hasSailed, latest, links } = await this.read(sailing, actor.companyID);
    if (input.kind === "sailed" && !hasSailed) throw APIError.failedPrecondition("This sailing is not set to Departed yet: set its stage first.");
    const rows = rowsOfKind(lists, input.kind);
    const asked = [...new Set(input.shipmentIds)];
    const refusal = recordRefusal(asked, rows, input.kind, links);
    if (refusal) throw APIError.invalidArgument(refusal);
    const changed = input.seen ? changedSinceSeen(asked, rows, input.kind, input.seen) : null;
    if (changed) throw APIError.aborted(changed);
    const ids = input.kind !== "sailed" ? asked.filter((id) => !rows.find((r) => r.shipmentId === id)?.told) : asked;
    if (ids.length === 0) return { hasSailed, ...lists, recorded: 0 };
    const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
    const kind = input.kind;
    const channel = input.channel;
    const notices = ids.map((shipmentId) => {
      const row = rows.find((r) => r.shipmentId === shipmentId)!;
      return { shipmentId, kind, channel, toldTo: row.customer.trim(), subject: noticeSubject(kind, name, row).trim(), note, toldById: actor.userID };
    });
    const written = await noticeRepo.createForShipments(actor.companyID, notices, latest(kind));
    if (!written) throw APIError.notFound("A ticked shipment was not found: nothing was recorded. Read the list again.");
    // A customer told that their cargo was rolled, left behind or moved to other dates is news sales must find in the customer's own
    // Communication log (Owl Council 2, S2), as a notice written on the shipment's page is
    // (customerNotice.service). Best effort: the notices stand either way, and what did not get there is named (COL-2785).
    const notLogged: string[] = [];
    if (kind !== "sailed") {
      const customerOf = new Map((await logRepo.noticeLinks(sailing.id, actor.companyID)).map((l) => [l.shipmentId, l.customerId]));
      for (const n of written) {
        const customerId = customerOf.get(n.shipmentId);
        if (!customerId) continue;
        const jobNumber = rows.find((r) => r.shipmentId === n.shipmentId)?.jobNumber ?? "";
        try {
          await customers._internalNoteFromShipment({ customerId, type: noteTypeOf(channel), content: [n.subject, jobNumber && `job ${jobNumber}`, n.toldTo && `to ${n.toldTo}`].filter(Boolean).join(" · ") });
        } catch (err) {
          notLogged.push(jobNumber || "A shipment with no number yet");
          log.warn(err, "Co-Loading: a customer notice did not reach the Communication log", { shipmentId: n.shipmentId });
        }
      }
    }
    // How many were really written: the screen says that many, not how many were ticked.
    const answer = { ...(await this.list(sailing.id, actor.companyID)), recorded: written.length };
    return notLogged.length > 0 ? { ...answer, notLogged } : answer;
  }
}

export const coLoadingNoticesService = new CoLoadingNoticesService();

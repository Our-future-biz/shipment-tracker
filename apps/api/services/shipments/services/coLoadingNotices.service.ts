import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { MessageSailing, SailingCustomerNotices, SailingMessages } from "../interfaces/interfaces";
import { isNoticeChannel, isNoticeDay, noteTypeOf } from "../lib/customerNotice";
import { changedSinceSeen, customerLists, isSailingNoticeKind, NOTICE_KINDS_READ, NOTICE_NOTE_MAX, noticeSubject, recordRefusal, rowsOfKind, type CustomerLists, type SeenRow } from "../lib/coLoadingNotices";
import { boxFigures } from "../lib/boxUtilization";
import { rightNow } from "../lib/coLoadingClock";
import { recipientOf, type KnownCompanies } from "../lib/coLoadingMessages";
import { cutoffPassed, stageHasLeft } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { userNamesOf } from "../lib/userName";
import { coLoadingLogRepository as logRepo } from "../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository as sailingRepo } from "../repositories/coLoadingSailing.repository";
import { shipmentCustomerNoticeRepository as noticeRepo } from "../repositories/shipmentCustomerNotice.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { masterJobArrivalsOf, sailingEtasOf, toItem } from "./coLoadingSailingShared";
import { coLoadingServiceService } from "./coLoadingService.service";

/** Who was told of a ticked shipment, where its message said so: its customer or its consignee, and the ETA it gave. */
export interface ToldParty {
  shipmentId: string;
  party: string;
  eta?: string;
}

const KINDS_ASKED = "Say what the customers were told: that the cargo is booked, sailed, was rolled or left behind, or that the dates changed.";

// A Co-Loading sailing's customer notices (Council Outlay 14, C6): which customers were told that
// their cargo sailed, was rolled to a later sailing or left behind, or that its dates moved, and the recording of that for
// several shipments together. Each is the shipment's own customer notice (the record
// customerNotice.service keeps), so it stands on the shipment's Tracking tab too. For everyone; the
// app sends nothing.
class CoLoadingNoticesService {
  /** A cancelled one too (Council Outlay 19, K14): its customers are told all the same. */
  private async sailing(id: string, companyId: string) {
    const row = await sailingRepo.getKept(id, companyId);
    if (!row) throw APIError.notFound("Sailing not found");
    return row;
  }

  /**
   * The lists as they stand; the id of each shipment's latest notice of each kind, which a recording judged on this read
   * hands on (shipmentCustomerNotice.repository createForShipments); and the sailing's links they were read from.
   */
  private async read(sailing: CoLoadingSailingRecord, companyId: string): Promise<{ lists: CustomerLists; hasSailed: boolean; latest: (kind: string) => Map<string, string>; links: { shipmentId: string; jobNumber: string; customer: string; customerId: string | null; consignee: string; consigneeId: string | null; removedAt: Date | null; loadedColli: number | null }[] }> {
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const [stored, changes, etas] = await Promise.all([logRepo.noticeLinks(sailing.id, companyId), logRepo.departureChangesOf([sailing.id], companyId), sailingEtasOf([sailing], () => service, companyId)]);
    const links = stored.map((l) => ({ ...l, movedTo: [l.movedToVessel, l.movedToVoyage].filter(Boolean).join(" ") }));
    const notices = await noticeRepo.ofKinds([...new Set(links.map((l) => l.shipmentId))], NOTICE_KINDS_READ, companyId);
    const names = await userNamesOf(notices.map((n) => n.toldById));
    const told = notices.map((n) => ({ shipmentId: n.shipmentId, kind: n.kind, toldAt: n.createdAt, toldByName: n.toldById ? (names.get(n.toldById) ?? "") : "", channel: n.channel, etaPod: n.etaPod, subject: n.subject }));
    // Nobody is told a sailing has sailed before it has: the list opens with the stage Departed.
    const hasSailed = stageHasLeft(sailing.stage);
    return {
      lists: customerLists(links, told, { departureDate: sailing.departureDate, hasSailed, changes, eta: etas.get(sailing.id), cutoffPassed: cutoffPassed(sailing, rightNow()) }, CANCELLED_STATUS),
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
   * What the messages to the customers of these shipments are written from (Council Outlay 19, S3, S4): who each goes to, in
   * which language, and the dates of the sailing each is on now. Only for shipments on the list of that kind, as a
   * recording takes them. Writes nothing. A Customer Database that does not answer leaves the languages and contacts out, and says so.
   */
  async messages(id: string, kind: string, shipmentIds: readonly string[], companyId: string): Promise<SailingMessages> {
    if (!isSailingNoticeKind(kind)) throw APIError.invalidArgument(KINDS_ASKED);
    const sailing = await this.sailing(id, companyId);
    const { lists, hasSailed, links } = await this.read(sailing, companyId);
    this.requireStage(kind, hasSailed);
    const rows = rowsOfKind(lists, kind);
    const asked = [...new Set(shipmentIds)];
    const refusal = recordRefusal(asked, rows, kind, links);
    if (refusal) throw APIError.invalidArgument(refusal);
    const [shipments, cargo, on] = await Promise.all([logRepo.messageShipments(asked, companyId), sailingRepo.cargoOfShipments(asked, companyId), sailingRepo.sailingsOf(asked, companyId)]);
    const sailingOf = new Map(on.map((l) => [l.shipmentId, l.sailingId]));
    const [known, sailings] = await Promise.all([
      this.companiesOf(shipments.flatMap((s) => [s.customerId, s.consigneeId])),
      Promise.all([...new Set(on.map((l) => l.sailingId))].map((sailingId) => this.messageSailing(sailingId, companyId))),
    ]);
    return {
      kind,
      sailings,
      companiesRead: known !== null,
      shipments: shipments.map((s) => {
        const held = cargo.get(s.id);
        const { colli, weightKg, volumeCbm } = held ? boxFigures(held) : { colli: 0, weightKg: 0, volumeCbm: 0 };
        const row = rows.find((r) => r.shipmentId === s.id)!;
        const inBox = kind === "sailed" ? links.find((l) => l.shipmentId === s.id && l.removedAt === null)?.loadedColli : null;
        return {
          shipmentId: s.id,
          jobNumber: s.jobNumber,
          customerReference: s.customerReference,
          ...recipientOf(s, known ?? { customers: new Map(), contacts: [] }),
          pol: s.pol,
          pod: s.pod,
          colli,
          weightKg,
          volumeCbm,
          actualDeparture: s.actualDeparture,
          estimatedArrival: s.estimatedArrival,
          actualArrival: s.actualArrival,
          etaWarehouse: s.etaWarehouse,
          sailingId: sailingOf.get(s.id) ?? null,
          ...(inBox && inBox < colli ? { loadedColli: inBox } : {}),
          ...(row.sailingCancelled ? { sailingCancelled: true as const } : {}),
          ...(row.moved?.some((m) => m.what === "Departure") ? { departureMoved: true as const } : {}),
          seen: { ...(row.told ? { toldAt: row.told.at } : {}), ...(row.movedAt ? { movedAt: row.movedAt } : {}) },
        };
      }),
    };
  }

  /** Nobody is told a sailing has sailed before it has, nor that they are booked on one that has left. */
  private requireStage(kind: string, hasSailed: boolean): void {
    if (kind === "sailed" && !hasSailed) throw APIError.failedPrecondition("This sailing is not set to Departed yet: set its stage first.");
    if (kind === "booking_confirmed" && hasSailed) throw APIError.failedPrecondition("This sailing has left: there is no booking to confirm any more. Tell the customers that their cargo sailed.");
  }

  private async messageSailing(id: string, companyId: string): Promise<MessageSailing> {
    const row = await this.sailing(id, companyId);
    const service = await coLoadingServiceService.get(row.serviceId, companyId);
    const arrivals = await masterJobArrivalsOf([row], () => service, companyId);
    return { ...toItem(row, service), ...arrivals.get(row.id), direction: service.direction, deliverTo: service.deliverTo };
  }

  /** These companies and their contacts in the Customer Database; null when it did not answer. */
  private async companiesOf(ids: readonly (string | null)[]): Promise<KnownCompanies | null> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return { customers: new Map(), contacts: [] };
    try {
      const found = await customers._internalCustomerRefs({ customerIds: wanted });
      return { customers: new Map(found.customers.map((c) => [c.id, c])), contacts: found.contacts };
    } catch (err) {
      log.warn(err, "Co-Loading: the languages and contacts of the customers to tell could not be read", { customers: wanted.length });
      return null;
    }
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
  async record(id: string, input: { kind: string; shipmentIds: string[]; channel: string; note?: string; seen?: SeenRow[]; told?: ToldParty[] }, actor: { userID: string; companyID: string }): Promise<SailingCustomerNotices> {
    if (!isSailingNoticeKind(input.kind)) throw APIError.invalidArgument(KINDS_ASKED);
    if (!isNoticeChannel(input.channel)) throw APIError.invalidArgument("Say how the customers were told.");
    const note = (input.note ?? "").trim();
    if (note.length > NOTICE_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${NOTICE_NOTE_MAX} characters.`);
    const sailing = await this.sailing(id, actor.companyID);
    const { lists, hasSailed, latest, links } = await this.read(sailing, actor.companyID);
    this.requireStage(input.kind, hasSailed);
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
    const party = this.partiesTold(ids, links, input.told ?? []);
    const notices = ids.map((shipmentId) => {
      const row = rows.find((r) => r.shipmentId === shipmentId)!;
      const { name: toldTo, eta } = party(shipmentId);
      return { shipmentId, kind, channel, toldTo, ...(eta ? { etaPod: eta } : {}), subject: noticeSubject(kind, name, row).trim(), note, toldById: actor.userID };
    });
    const written = await noticeRepo.createForShipments(actor.companyID, notices, latest(kind));
    if (!written) throw APIError.notFound("A ticked shipment was not found: nothing was recorded. Read the list again.");
    // A customer told that their cargo was rolled, left behind or moved to other dates is news sales must find in the customer's own
    // Communication log (Owl Council 2, S2), as a notice written on the shipment's page is
    // (customerNotice.service). Best effort: the notices stand either way, and what did not get there is named (COL-2785).
    const notLogged: string[] = [];
    if (kind !== "sailed") {
      for (const n of written) {
        const customerId = party(n.shipmentId).id;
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

  /** Who each of these shipments' message went to: the customer, unless it was said to be the consignee (an overseas agent's shipment). */
  private partiesTold(ids: readonly string[], links: readonly { shipmentId: string; jobNumber: string; customer: string; customerId: string | null; consignee: string; consigneeId: string | null }[], told: readonly ToldParty[]) {
    const linkOf = new Map(links.map((l) => [l.shipmentId, l]));
    const saidOf = new Map(told.map((t) => [t.shipmentId, t]));
    for (const id of ids) {
      const said = saidOf.get(id);
      if (!said) continue;
      if (said.party !== "customer" && said.party !== "consignee") throw APIError.invalidArgument("Say whether the customer or the consignee was told");
      if (said.eta !== undefined && !isNoticeDay(said.eta)) throw APIError.invalidArgument("The ETA told to the customer is no date");
      if (said.party === "consignee" && !linkOf.get(id)?.consigneeId) throw APIError.failedPrecondition(`${linkOf.get(id)?.jobNumber || "A ticked shipment"}: its consignee is not linked to the Customer Database, so the notice can't be recorded as told to them. Nothing was recorded.`);
    }
    return (shipmentId: string): { id: string | null; name: string; eta?: string } => {
      const link = linkOf.get(shipmentId);
      const said = saidOf.get(shipmentId);
      const [id, name] = said?.party === "consignee" ? [link?.consigneeId, link?.consignee] : [link?.customerId, link?.customer];
      return { id: id ?? null, name: (name ?? "").trim(), ...(said?.eta ? { eta: said.eta } : {}) };
    };
  }
}

export const coLoadingNoticesService = new CoLoadingNoticesService();

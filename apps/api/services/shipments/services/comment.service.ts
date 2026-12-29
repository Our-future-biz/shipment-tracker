import {
  exceptionNotice,
  TRUCKING_EXCEPTION_TOLD,
  truckingExceptionNotice,
  WAREHOUSE_EXCEPTION_TOLD,
  warehouseExceptionNotice,
  type TruckingExceptionFacts,
  type WarehouseExceptionFacts,
} from "../lib/trackingChatNotice";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { isUuid } from "../../../lib/uuid";
import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { shipmentAttachmentRepository } from "../repositories/shipmentAttachment.repository";
import type { ShipmentCommentRecord } from "../schemas/shipmentComment.schema";
import { nameOf, userNames } from "../../../lib/userNames";
import { APP_AUTHOR_NAME, withSuperadminNames } from "../../../lib/superadminNames";
import { attachmentContentUrl } from "../lib/contentToken";
import { customsOfficeRequestNotice, documentChangeNotice } from "../lib/customsOfficeNotice";
import { canManageDocuments } from "../lib/documentRules";
import { COMPARED_WITH, REMEASURE_INFORMED, chargeKindOf, remeasureNotice, shipmentFiguresFor, toleranceOf, type CargoFigures, type ComparedWith } from "../lib/remeasureNotice";
import { roundedFigures } from "../lib/remeasureAccept";
import { chatDeleteRefusal, chatStrikeRefusal } from "../../../lib/chatRule";
import { iso } from "../../../lib/db/serialize";
import { companyUsers, companyUsersWithRoles } from "../../../lib/companyUsers";
import type { CommentItem, CommentMentionItem, CommentUnreadItem, RemeasureNoticeResult, RemeasureSource } from "../interfaces/interfaces";
import { attachmentService } from "./attachment.service";
import { shipmentService } from "./shipment.service";

type ChatFile = Awaited<ReturnType<typeof shipmentAttachmentRepository.listChatFilesByShipmentId>>[number];

export interface NewComment {
  message: string;
  attachmentIds: string[];
  mentionedUserIds: string[];
}

/** What the warehouse's Inform Operations tells a shipment's chat. */
export interface RemeasureNoticeInput {
  /** The totals of the warehouse's saved remeasured lines. */
  remeasured: CargoFigures;
  /** What the warehouse's screen compared them with (lib/remeasureNotice COMPARED_WITH). */
  comparedWith: string;
  /** Which warehouse informed: kept with the record, so the Alert says where the lines are. */
  source: RemeasureSource;
  /** Typed with Inform Operations; "" for none. */
  note: string;
  /** Warehouse's tolerance as a share (a setting there); left out or unreadable, its 5 %. */
  tolerance?: number;
}

const MAX_NOTICE_NOTE = 2_000;
const isFigure = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** How long the bell keeps a read mention, counted from when it was written. */
export const READ_MENTION_KEEP_DAYS = 7;

class CommentService {
  async list(shipmentId: string, companyId: string, userId: string): Promise<CommentItem[]> {
    await shipmentService.requireLive(shipmentId, companyId);
    const [comments, files, othersReadAt, names] = await Promise.all([
      shipmentCommentRepository.listByShipmentId(shipmentId, companyId),
      shipmentAttachmentRepository.listChatFilesByShipmentId(shipmentId, companyId),
      shipmentCommentRepository.lastReadByOthers(companyId, userId, shipmentId),
      userNames(),
    ]);
    const everybody = await withSuperadminNames(names, comments.map((c) => c.authorId), APP_AUTHOR_NAME);
    return comments.map((c) => this.toItem(c, files, othersReadAt, everybody, userId));
  }

  // The API shape of a message: its author by name, the e-mail for a user with none (user council x4,
  // mock test of 21 Nov), its files with download links, and — on the reader's own messages — whether
  // a colleague has opened the chat since.
  private toItem(
    c: ShipmentCommentRecord,
    files: ChatFile[],
    othersReadAt: Date | null,
    names: Map<string, string>,
    userId: string,
  ): CommentItem {
    return {
      id: c.id,
      shipmentId: c.shipmentId,
      authorId: c.authorId,
      authorName: names.get(c.authorId) ?? "",
      message: c.message,
      createdAt: iso(c.createdAt),
      attachments: files
        .filter((f) => f.commentId === c.id)
        .map(({ id, fileName, fileSize, fileType }) => ({
          id,
          fileName,
          fileSize,
          fileType,
          contentUrl: attachmentContentUrl(c.shipmentId, id, c.companyId),
        })),
      readByOthers: c.authorId === userId && !!othersReadAt && othersReadAt >= c.createdAt,
      struckAt: c.struckAt ? iso(c.struckAt) : null,
    };
  }

  async unreadCounts(companyId: string, userId: string): Promise<CommentUnreadItem[]> {
    return shipmentCommentRepository.unreadCounts(companyId, userId);
  }

  async markRead(shipmentId: string, companyId: string, userId: string): Promise<void> {
    await shipmentService.requireLive(shipmentId, companyId);
    await shipmentCommentRepository.markRead(companyId, userId, shipmentId);
  }

  // The bell's mentions: unread ones, and read ones written in the last READ_MENTION_KEEP_DAYS days.
  async unreadMentions(companyId: string, userId: string): Promise<CommentMentionItem[]> {
    const [rows, names] = await Promise.all([shipmentCommentRepository.unreadMentions(companyId, userId, READ_MENTION_KEEP_DAYS), userNames()]);
    const everybody = await withSuperadminNames(names, rows.map((r) => r.authorId), APP_AUTHOR_NAME);
    return rows.map((r) => ({
      id: r.id,
      shipmentId: r.shipmentId,
      jobNumber: r.jobNumber ?? "",
      authorName: everybody.get(r.authorId) ?? "",
      message: r.message,
      createdAt: iso(r.createdAt),
      unread: !r.readAt || r.createdAt > r.readAt,
    }));
  }

  async create(shipmentId: string, companyId: string, authorId: string, input: NewComment): Promise<CommentItem> {
    if (!input.message.trim() && input.attachmentIds.length === 0) {
      throw APIError.invalidArgument("message or attachment is required");
    }
    await shipmentService.requireLive(shipmentId, companyId);
    // Only real colleagues from the same company can be tagged, and never yourself (the @ list never
    // offers the writer; the warehouse's notice, which may tag its writer, is postRemeasureNotice).
    const tagged = [...new Set(input.mentionedUserIds)].filter((id) => id !== authorId);
    const colleagues = tagged.length ? await this.colleaguesToTag() : await userNames();
    const mentions = tagged.filter((id) => colleagues.has(id));
    const comment = await shipmentCommentRepository.createForCompany(companyId, {
      shipmentId,
      authorId,
      message: input.message,
      mentionedUserIds: mentions,
    });
    await shipmentAttachmentRepository.linkToComment(input.attachmentIds, comment.id, shipmentId, companyId);
    const files = await shipmentAttachmentRepository.listChatFilesByShipmentId(shipmentId, companyId);
    return this.toItem(comment, files, null, await withSuperadminNames(colleagues, [authorId]), authorId);
  }

  // The company's users by id, for a message that tags somebody: they decide who is tagged, so when
  // they can't be read the message is refused (it can be sent again) rather than saved with its
  // tags quietly dropped - nobody would hear of it. A message that tags nobody reads them with
  // userNames, which only shows the author. By id, each user's name (the e-mail for one with none).
  private async colleaguesToTag(): Promise<Map<string, string>> {
    try {
      return new Map((await companyUsers()).map((u) => [u.id, nameOf(u)]));
    } catch (err) {
      log.warn(err, "chat: the colleagues a message tags could not be read");
      throw APIError.unavailable("The colleagues you tagged can't be checked right now - send the message again in a moment");
    }
  }

  /**
   * "Cargo has been remeasured by the warehouse" in a shipment's chat, for the warehouse's Inform
   * Operations: the shipment's figures against the remeasured ones, tagging the shipment's Person in
   * Charge and Holiday Cover as stored - resolved here, never sent by a browser. The one clicking is
   * tagged too when they are one of them: the notice then shows in their own notifications and marks
   * the chat unread for them (unreadCounts counts a writer's own message that tags them). Throws when
   * the company's users can't be read, rather than post a notice that tags nobody. Answers who was
   * tagged (e-mails), so the warehouse can say so - or that nobody is set to notify.
   */
  async postRemeasureNotice(shipmentId: string, companyId: string, authorId: string, input: RemeasureNoticeInput): Promise<RemeasureNoticeResult> {
    const { comparedWith, source, note } = input;
    if (!COMPARED_WITH.some((c) => c === comparedWith)) throw APIError.invalidArgument(`comparedWith must be one of: ${COMPARED_WITH.join(", ")}`);
    if (![input.remeasured?.colli, input.remeasured?.weightKg, input.remeasured?.volumeCbm].every(isFigure)) {
      throw APIError.invalidArgument("The remeasured colli, kg and CBM must be numbers of 0 or more");
    }
    if (note.length > MAX_NOTICE_NOTE) throw APIError.invalidArgument(`The note is too long (at most ${MAX_NOTICE_NOTE} characters)`);
    // Rounded as the shipment's side is (kg 0.1, m³ 0.001), so 92.75 kg told is the 92.8 kg stored.
    const remeasured = roundedFigures(input.remeasured);
    const shipment = await shipmentService.get(shipmentId, companyId);
    const users = await companyUsers();
    // The shipment's figures, a figure its lines lack from its own totals (lib/remeasureNotice).
    const ours = shipmentFiguresFor(shipment, comparedWith as ComparedWith);
    // What the freight is charged by decides whether a figure only the warehouse measured is a
    // difference (mock test council Y9); kept with the record, so the Alerts tab reads it as told.
    const charge = chargeKindOf(shipment.freightMode, shipment.loadType);
    // Warehouse's own tolerance (a company setting there), kept with the record so every
    // later reader judges the difference as the warehouse's screen did when it informed.
    const tolerance = toleranceOf(input.tolerance);
    const notice = remeasureNotice(shipment, users, ours, remeasured, note, charge, tolerance);
    // The message and its record (the Alerts tab lists those whose figures differ), together.
    const comment = await shipmentCommentRepository.createWithHistory(
      companyId,
      { shipmentId, authorId, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) },
      (commentId) => ({
        field: REMEASURE_INFORMED,
        oldValue: JSON.stringify(ours),
        newValue: JSON.stringify({ colli: remeasured.colli, weightKg: remeasured.weightKg, volumeCbm: remeasured.volumeCbm, comparedWith, source, charge, tolerance, commentId }),
      }),
    );
    return { commentId: comment.id, tagged: notice.tagged.map((u) => u.email) };
  }

  /**
   * A reported exception in the shipment's chat, as the one reporting, tagging its Person in Charge
   * and Holiday Cover: the reason is then where the conversation is, and under their bell.
   */
  async postExceptionNotice(
    shipment: { id: string; personInCharge: string; holidayCover: string },
    companyId: string,
    authorId: string,
    exception: { label: string; day: string; note: string },
  ): Promise<void> {
    const notice = exceptionNotice(shipment, await companyUsers(), exception, authorId);
    await shipmentCommentRepository.createForCompany(companyId, {
      shipmentId: shipment.id,
      authorId,
      message: notice.message,
      mentionedUserIds: notice.tagged.map((u) => u.id),
    });
  }

  /**
   * A damage / short / over exception the warehouse recorded, in the shipment's chat as the one who
   * recorded it, tagging the Person in Charge, the Holiday Cover and the Sales Person - and a line in
   * the shipment's history that carries the gate's key (`idempotencyKey`, its outbox row): a delivery
   * sent again finds the key and posts nothing more. False when it was told before.
   */
  async postWarehouseExceptionNotice(shipmentId: string, companyId: string, authorId: string, e: WarehouseExceptionFacts, idempotencyKey: string): Promise<boolean> {
    const shipment = await shipmentService.get(shipmentId, companyId);
    const key = idempotencyKey.trim();
    if (key && (await shipmentAuditRepository.hasValue(companyId, shipmentId, WAREHOUSE_EXCEPTION_TOLD, key))) return false;
    const notice = warehouseExceptionNotice(shipment, await companyUsers(), e, authorId);
    const comment = { shipmentId, authorId, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) };
    const history = () => ({ field: WAREHOUSE_EXCEPTION_TOLD, oldValue: key || null, newValue: `${e.type}${e.pieces ? ` ${e.pieces} colli` : ""}${e.ref ? ` on ${e.ref}` : ""}` });
    // With a key, looked for again and written under one lock of it: two deliveries of the same row at the same
    // moment post one line (Test Council S3-13). The look above only spares the work of an ordinary repeat.
    if (key) return !!(await shipmentCommentRepository.createWithHistoryOnce(companyId, comment, history, { field: WAREHOUSE_EXCEPTION_TOLD, key }));
    await shipmentCommentRepository.createWithHistory(companyId, comment, history);
    return true;
  }

  /** Whether the shipment's people were told of this Trucking exception before (its id in the history). */
  async truckingExceptionTold(shipmentId: string, companyId: string, exceptionId: string): Promise<boolean> {
    return shipmentAuditRepository.hasValue(companyId, shipmentId, TRUCKING_EXCEPTION_TOLD, exceptionId);
  }

  /**
   * An exception recorded in Trucking (Owl Council 3, S5) in the shipment's chat as the one who recorded it,
   * tagging the Person in Charge, the Holiday Cover and the Sales Person - so it shows under their bell - and a
   * line in the shipment's history that carries the exception's id: a send repeated posts nothing more, and two
   * deliveries at the same moment post one line - looked for again and written under one lock of the id, as the
   * warehouse's notice is. False when it was told before.
   */
  async postTruckingExceptionNotice(shipmentId: string, companyId: string, authorId: string, e: TruckingExceptionFacts, exceptionId: string): Promise<boolean> {
    const shipment = await shipmentService.get(shipmentId, companyId);
    if (await this.truckingExceptionTold(shipmentId, companyId, exceptionId)) return false;
    const notice = truckingExceptionNotice(shipment, await companyUsers(), e, authorId);
    const written = await shipmentCommentRepository.createWithHistoryOnce(
      companyId,
      { shipmentId, authorId, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) },
      () => ({ field: TRUCKING_EXCEPTION_TOLD, oldValue: exceptionId, newValue: `${e.label}${e.pieces ? ` ${e.pieces} colli` : ""} on ${e.consignmentRef}` }),
      { field: TRUCKING_EXCEPTION_TOLD, key: exceptionId },
    );
    return !!written;
  }

  /**
   * A request to change a Customs Office in the shipment's chat, as the one asking, tagging everyone
   * who can answer it: it then also shows under their bell, like any message that tags them.
   */
  async postCustomsOfficeRequestNotice(
    shipmentId: string,
    companyId: string,
    authorId: string,
    request: { fromOffice: string; toOffice: string; reason: string },
  ): Promise<void> {
    const notice = customsOfficeRequestNotice(request, await companyUsersWithRoles(), authorId);
    await shipmentCommentRepository.createForCompany(companyId, {
      shipmentId,
      authorId,
      message: notice.message,
      mentionedUserIds: notice.tagged.map((u) => u.id),
    });
  }

  /**
   * A request to replace an approved document in the shipment's chat, as the one asking, tagging
   * everyone who can answer it: it then also shows under their bell, like any message that tags them.
   */
  async postDocumentChangeNotice(
    shipmentId: string,
    companyId: string,
    authorId: string,
    request: { fileName: string; documentType: string; newFileName: string; reason: string },
  ): Promise<void> {
    const notice = documentChangeNotice(request, await companyUsersWithRoles(), authorId);
    await shipmentCommentRepository.createForCompany(companyId, {
      shipmentId,
      authorId,
      message: notice.message,
      mentionedUserIds: notice.tagged.map((u) => u.id),
    });
  }

  // A message of a live shipment: a deleted shipment's chat is not shown, so it is not changed either.
  private async line(shipmentId: string, id: string, companyId: string): Promise<ShipmentCommentRecord> {
    await shipmentService.requireLive(shipmentId, companyId);
    const comment = isUuid(id) ? await shipmentCommentRepository.getByIdForCompany(id, companyId) : null;
    if (comment?.shipmentId !== shipmentId) throw APIError.notFound("Message not found");
    return comment;
  }

  // Who may delete is lib/chatRule. Deleting a message takes the files sent with it along (they also
  // show on the Documents tab) - but only a manager deletes a document, so a regular user's message
  // goes and its files stay. So does the document of a supplier invoice that is approved or paid (attachmentService
  // refuses it). The files go first and the message last: stopped halfway, the message is still there to delete again.
  async delete(shipmentId: string, id: string, companyId: string, userId: string, role: string): Promise<void> {
    const refusal = chatDeleteRefusal(await this.line(shipmentId, id, companyId), userId, role);
    if (refusal) throw APIError.permissionDenied(refusal);
    let keepsFiles = !canManageDocuments(role);
    if (!keepsFiles) {
      for (const fileId of await shipmentAttachmentRepository.listIdsByCommentId(id, companyId)) {
        try {
          await attachmentService.delete(shipmentId, fileId, companyId, userId);
        } catch (e) {
          // Deleted or replaced by someone else a moment ago: nothing left to take along.
          if (e instanceof APIError && e.code === ErrCode.NotFound) continue;
          if (!(e instanceof APIError) || e.code !== ErrCode.FailedPrecondition) throw e;
          keepsFiles = true;
        }
      }
    }
    await shipmentCommentRepository.softDeleteForCompany(id, companyId);
    if (keepsFiles) await shipmentAttachmentRepository.unlinkFromComment(id, companyId);
  }

  // The writer crosses out their own message: it stays in the chat, struck through, for good.
  async strike(shipmentId: string, id: string, companyId: string, userId: string): Promise<void> {
    const comment = await this.line(shipmentId, id, companyId);
    const refusal = chatStrikeRefusal(comment, userId);
    if (refusal) throw APIError.permissionDenied(refusal);
    if (!comment.struckAt) await shipmentCommentRepository.updateForCompany(id, companyId, { struckAt: new Date() });
  }
}

export const commentService = new CommentService();

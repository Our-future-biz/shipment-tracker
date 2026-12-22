import { randomUUID } from "node:crypto";
import { isUuid } from "../../../lib/uuid";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import type { Actor } from "../../../lib/rbac";
import { chatDeleteRefusal, chatStrikeRefusal } from "../../../lib/chatRule";
import { quoteThreadOf } from "../../../lib/salesReference";
import type { FileContent } from "../../../lib/fileContent";
import { quoteCommentRepository } from "../repositories/quoteComment.repository";
import { salesQuoteRepository } from "../repositories/salesQuote.repository";
import { quoteAttachmentBucket } from "../storage/quoteAttachmentBucket";
import { chatFileUrl, companyOfChatFileToken } from "../lib/chatFileToken";
import { companyPeople, type People } from "../lib/people";
import { nameOf } from "../../../lib/userNames";
import { TARIFF_CHECK_AUTHOR_ID, TARIFF_CHECK_AUTHOR_NAME } from "../lib/tariffOvernight";
import type { QuoteCommentRecord } from "../schemas/quoteComment.schema";
import type { QuoteCommentItem, QuoteCommentMentionItem, QuoteCommentUnreadItem } from "../interfaces/interfaces";

// The quotes' chat, as the shipments chat: colleagues write, tag each other with @ (a tagged
// colleague is notified under the bell), send files, and see unread counts. Everything is filed
// under the original Sales Reference: a revision (QCZ…001-R1) opens the same thread as the quote it
// revises (QCZ…001), so the whole conversation is under every revision. Any user of the company.
// Who wrote a message is shown by name, the e-mail for a user with none, as the shipments chat shows it
// (mock test of 21 Nov): the same panel shows both chats, and the bell lists both chats' mentions side
// by side (review of system-22).

/** How long the bell keeps a read mention, counted from when it was written. */
export const READ_MENTION_KEEP_DAYS = 7;
const MAX_MESSAGE = 5000;
const MAX_FILES_PER_MESSAGE = 10;

export interface NewQuoteComment {
  message: string;
  fileIds: string[];
  mentionedUserIds: string[];
}

export interface NewQuoteChatFile {
  fileName: string;
  fileSize: number;
  fileType: string;
  contentBase64: string;
}

type ChatFile = Awaited<ReturnType<typeof quoteCommentRepository.listChatFiles>>[number];

/** The thread a Sales Reference belongs to: its original reference (revisions share it). */
// Without the letters of the Freight Mode: a renamed quote keeps its conversation (lib/salesReference).
export const threadOf = (quoteNumber: string) => quoteThreadOf(quoteNumber);

class QuoteChatService {
  // The thread of a live sales quote of the company; not found otherwise.
  private async thread(actor: Actor, quoteNumber: string): Promise<{ threadRef: string; quoteNumber: string }> {
    const quote = await salesQuoteRepository.loadSales(actor.companyID, quoteNumber);
    if (!quote) throw APIError.notFound("Quote not found");
    return { threadRef: threadOf(quote.quoteNumber), quoteNumber: quote.quoteNumber };
  }

  async list(actor: Actor, quoteNumber: string): Promise<QuoteCommentItem[]> {
    const { threadRef } = await this.thread(actor, quoteNumber);
    const [comments, files, othersReadAt, people] = await Promise.all([
      quoteCommentRepository.listByThread(actor.companyID, threadRef),
      quoteCommentRepository.listChatFiles(actor.companyID, threadRef),
      quoteCommentRepository.lastReadByOthers(actor.companyID, actor.userID, threadRef),
      companyPeople(actor),
    ]);
    const names = writerNames(people);
    return comments.map((c) => toItem(c, files, othersReadAt, names, actor.userID));
  }

  // A file for the next message: stored now, tied to the message when it is sent.
  async uploadFile(actor: Actor, quoteNumber: string, file: NewQuoteChatFile): Promise<{ id: string }> {
    const { threadRef } = await this.thread(actor, quoteNumber);
    const fileName = file.fileName.trim().slice(0, 255);
    if (!fileName) throw APIError.invalidArgument("The file has no name");
    // As a shipment's files: the storage takes no empty one ("missing field `size`", mock test SA30-1040).
    const bytes = Buffer.from(file.contentBase64, "base64");
    if (bytes.length === 0) throw APIError.invalidArgument("The file is empty");
    const storageKey = `${actor.companyID}/chat/${threadRef}/${randomUUID()}`;
    await quoteAttachmentBucket.upload(storageKey, bytes, { contentType: file.fileType || "application/octet-stream" });
    const row = await quoteCommentRepository.createFile(actor.companyID, threadRef, { fileName, fileSize: file.fileSize, fileType: file.fileType, storageKey });
    return { id: row.id };
  }

  async create(actor: Actor, quoteNumber: string, input: NewQuoteComment): Promise<QuoteCommentItem> {
    const message = input.message ?? "";
    const fileIds = [...new Set(input.fileIds ?? [])];
    if (!message.trim() && fileIds.length === 0) throw APIError.invalidArgument("message or attachment is required");
    if (message.length > MAX_MESSAGE) throw APIError.invalidArgument(`The message is too long (at most ${MAX_MESSAGE} characters)`);
    if (fileIds.length > MAX_FILES_PER_MESSAGE) throw APIError.invalidArgument(`At most ${MAX_FILES_PER_MESSAGE} files per message`);
    const { threadRef, quoteNumber: writtenOn } = await this.thread(actor, quoteNumber);
    // Only real colleagues of the company can be tagged, and never yourself.
    const people = await companyPeople(actor);
    const names = writerNames(people);
    const mentions = [...new Set(input.mentionedUserIds ?? [])].filter((id) => id !== actor.userID && people.emails.has(id));
    const comment = await quoteCommentRepository.createForCompany(actor.companyID, {
      threadRef,
      quoteNumber: writtenOn,
      authorId: actor.userID,
      authorName: names.get(actor.userID) ?? "",
      message,
      mentionedUserIds: mentions,
    });
    await quoteCommentRepository.linkFiles(actor.companyID, threadRef, fileIds, comment.id);
    const files = await quoteCommentRepository.listChatFiles(actor.companyID, threadRef);
    return toItem(comment, files, null, names, actor.userID);
  }

  private async line(actor: Actor, quoteNumber: string, commentId: string): Promise<QuoteCommentRecord> {
    const { threadRef } = await this.thread(actor, quoteNumber);
    const comment = isUuid(commentId) ? await quoteCommentRepository.getByIdForCompany(commentId, actor.companyID) : null;
    if (comment?.threadRef !== threadRef) throw APIError.notFound("Message not found");
    return comment;
  }

  // Who may delete is lib/chatRule; a message's files go with it.
  async delete(actor: Actor, quoteNumber: string, commentId: string): Promise<void> {
    const comment = await this.line(actor, quoteNumber, commentId);
    const refusal = chatDeleteRefusal(comment, actor.userID, actor.role);
    if (refusal) throw APIError.permissionDenied(refusal);
    if (!(await quoteCommentRepository.deleteWithFiles(actor.companyID, comment.threadRef, commentId))) throw APIError.notFound("Message not found");
  }

  // The writer crosses out their own message: it stays in the chat, struck through, for good.
  async strike(actor: Actor, quoteNumber: string, commentId: string): Promise<void> {
    const comment = await this.line(actor, quoteNumber, commentId);
    const refusal = chatStrikeRefusal(comment, actor.userID);
    if (refusal) throw APIError.permissionDenied(refusal);
    if (!comment.struckAt) await quoteCommentRepository.updateForCompany(commentId, actor.companyID, { struckAt: new Date() });
  }

  // Opening the chat (and anything arriving while it is open) counts as read.
  async markRead(actor: Actor, quoteNumber: string): Promise<void> {
    const { threadRef } = await this.thread(actor, quoteNumber);
    await quoteCommentRepository.markRead(actor.companyID, actor.userID, threadRef);
  }

  async unreadCounts(actor: Actor): Promise<QuoteCommentUnreadItem[]> {
    return quoteCommentRepository.unreadCounts(actor.companyID, actor.userID);
  }

  // The bell's quote mentions: unread ones, and read ones written in the last 7 days.
  async mentions(actor: Actor): Promise<QuoteCommentMentionItem[]> {
    const [rows, people] = await Promise.all([quoteCommentRepository.mentions(actor.companyID, actor.userID, READ_MENTION_KEEP_DAYS), companyPeople(actor)]);
    const names = writerNames(people);
    return rows.map((m) => ({
      id: m.id,
      quoteNumber: m.quoteNumber,
      threadRef: m.threadRef,
      authorName: authorNameOf(m.authorId, names, m.authorName),
      message: m.message,
      createdAt: m.createdAt.toISOString(),
      unread: !m.readAt || m.createdAt > m.readAt,
    }));
  }

  /** The bytes of a chat file for the public content endpoint: only with a valid token for it. */
  async fileContent(id: string, token: string | null): Promise<FileContent | null> {
    const companyId = companyOfChatFileToken(token, id);
    if (!companyId) return null;
    const row = await quoteCommentRepository.getFile(companyId, id);
    if (!row?.storageKey) return null;
    try {
      return { fileName: row.fileName, fileType: row.fileType, buffer: await quoteAttachmentBucket.download(row.storageKey) };
    } catch (err) {
      log.warn(err, "quote chat file missing from storage", { fileId: id });
      return null;
    }
  }
}

/**
 * The writers' names by user id: each user of the company by name, the e-mail for one with none
 * (lib/userNames nameOf). A superadmin working as the company is no user of it: they read by the
 * e-mail lib/people found for them.
 */
function writerNames({ users, emails }: People): Map<string, string> {
  return new Map([...emails, ...users.map((u): [string, string] => [u.id, nameOf(u)])]);
}

// A message of the overnight tariff check has no colleague behind it. A writer who is no user of the
// company now keeps what the message recorded: their name, or their e-mail on a message written
// before names were shown (review of system-22).
const authorNameOf = (authorId: string, names: Map<string, string>, recorded = "") =>
  authorId === TARIFF_CHECK_AUTHOR_ID ? TARIFF_CHECK_AUTHOR_NAME : names.get(authorId) || recorded || "";

function toItem(c: QuoteCommentRecord, files: ChatFile[], othersReadAt: Date | null, names: Map<string, string>, userId: string): QuoteCommentItem {
  return {
    id: c.id,
    quoteNumber: c.quoteNumber,
    threadRef: c.threadRef,
    authorId: c.authorId,
    authorName: authorNameOf(c.authorId, names, c.authorName),
    message: c.message,
    createdAt: c.createdAt.toISOString(),
    attachments: files
      .filter((f) => f.commentId === c.id)
      .map(({ id, fileName, fileSize, fileType }) => ({ id, fileName, fileSize, fileType, contentUrl: chatFileUrl(id, c.companyId) })),
    readByOthers: c.authorId === userId && !!othersReadAt && othersReadAt >= c.createdAt,
    struckAt: c.struckAt?.toISOString() ?? null,
  };
}

export const quoteChatService = new QuoteChatService();

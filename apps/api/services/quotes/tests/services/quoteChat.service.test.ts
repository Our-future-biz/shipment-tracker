import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The quotes' chat, run for real against stand-ins for the repositories, the bucket and the users.
// What matters most: every revision of a quote is filed under, and reads, the original reference.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("encore.dev/config", () => ({ secret: () => () => "test-secret" }));
vi.mock("~encore/clients", () => ({ auth: {} }));
// Who wrote a message is shown by name, the e-mail for a user with none - as these two are (by name:
// tests/whoByName.test.ts).
vi.mock("../../lib/people", () => ({
  companyPeople: vi.fn(async () => ({
    users: [
      { id: "u-me", email: "lukas@ourfuture.biz", displayName: "" },
      { id: "u-eva", email: "eva@ourfuture.biz", displayName: "" },
    ],
    emails: new Map([["u-me", "lukas@ourfuture.biz"], ["u-eva", "eva@ourfuture.biz"]]),
  })),
}));
vi.mock("../../storage/quoteAttachmentBucket", () => ({ quoteAttachmentBucket: { upload: vi.fn(), download: vi.fn() } }));
vi.mock("../../repositories/salesQuote.repository", () => ({ salesQuoteRepository: { loadSales: vi.fn() } }));
vi.mock("../../repositories/quoteComment.repository", () => ({
  quoteCommentRepository: {
    listByThread: vi.fn(),
    listChatFiles: vi.fn(),
    lastReadByOthers: vi.fn(),
    createForCompany: vi.fn(),
    linkFiles: vi.fn(),
    createFile: vi.fn(),
    getByIdForCompany: vi.fn(),
    updateForCompany: vi.fn(),
    deleteWithFiles: vi.fn(),
    markRead: vi.fn(),
    unreadCounts: vi.fn(),
    mentions: vi.fn(),
  },
}));

import { chatFileUrl, companyOfChatFileToken } from "../../lib/chatFileToken";
import { companyPeople } from "../../lib/people";
import { quoteAttachmentBucket } from "../../storage/quoteAttachmentBucket";
import { salesQuoteRepository } from "../../repositories/salesQuote.repository";
import { quoteCommentRepository } from "../../repositories/quoteComment.repository";
import { quoteChatService, READ_MENTION_KEEP_DAYS, threadOf } from "../../services/quoteChat.service";
import type { Actor } from "../../../../lib/rbac";

const quotes = vi.mocked(salesQuoteRepository);
const repo = vi.mocked(quoteCommentRepository);
const me: Actor = { userID: "u-me", companyID: "c1", role: "user" } as Actor;
const ROOT = "QCZ20261022003";

beforeEach(() => {
  vi.resetAllMocks();
  quotes.loadSales.mockImplementation(async (_c, quoteNumber) => ({ quoteNumber }) as never);
  repo.listByThread.mockResolvedValue([]);
  repo.listChatFiles.mockResolvedValue([]);
  repo.lastReadByOthers.mockResolvedValue(null);
});

describe("the thread of a quote", () => {
  it("is the original Sales Reference for every revision; a variant has its own", () => {
    expect(threadOf(ROOT)).toBe(ROOT);
    expect(threadOf(`${ROOT}-R1`)).toBe(ROOT);
    expect(threadOf(`${ROOT}-R12`)).toBe(ROOT);
    expect(threadOf(`${ROOT}-2`)).toBe(`${ROOT}-2`);
    expect(threadOf(`${ROOT}-2-R1`)).toBe(`${ROOT}-2`);
  });

  it("a revision reads and writes the original's thread, and marks it read", async () => {
    await quoteChatService.list(me, `${ROOT}-R2`);
    expect(repo.listByThread).toHaveBeenCalledWith("c1", ROOT);
    repo.createForCompany.mockImplementation(async (_c, row) => ({ id: "m1", companyId: "c1", createdAt: new Date("2026-10-23T10:00:00Z"), ...row }) as never);
    const item = await quoteChatService.create(me, `${ROOT}-R2`, { message: "hello @Eva Novak", fileIds: ["f1", "f1"], mentionedUserIds: ["u-eva", "u-me", "u-stranger"] });
    expect(repo.createForCompany).toHaveBeenCalledWith("c1", { threadRef: ROOT, quoteNumber: `${ROOT}-R2`, authorId: "u-me", authorName: "lukas@ourfuture.biz", message: "hello @Eva Novak", mentionedUserIds: ["u-eva"] });
    expect(repo.linkFiles).toHaveBeenCalledWith("c1", ROOT, ["f1"], "m1");
    expect(item).toMatchObject({ quoteNumber: `${ROOT}-R2`, threadRef: ROOT, authorName: "lukas@ourfuture.biz" });
    await quoteChatService.markRead(me, `${ROOT}-R1`);
    expect(repo.markRead).toHaveBeenCalledWith("c1", "u-me", ROOT);
  });

  it("shows a writer who is no user of the company by the e-mail the message recorded (a superadmin who worked as it)", async () => {
    repo.listByThread.mockResolvedValue([
      { id: "m2", companyId: "c1", threadRef: ROOT, quoteNumber: ROOT, authorId: "u-root", authorName: "root@platform.cz", message: "hi", createdAt: new Date("2026-10-23T10:00:00Z"), struckAt: null },
      { id: "m3", companyId: "c1", threadRef: ROOT, quoteNumber: ROOT, authorId: "u-me", authorName: "old@ourfuture.biz", message: "yo", createdAt: new Date("2026-10-23T10:01:00Z"), struckAt: null },
    ] as never);
    const items = await quoteChatService.list(me, ROOT);
    // A colleague is shown as the users have them now; the record only stands in for one who is none.
    expect(items.map((i) => i.authorName)).toEqual(["root@platform.cz", "lukas@ourfuture.biz"]);
    expect(companyPeople).toHaveBeenCalledWith(me);
  });

  it("refuses a quote that is not there, and an empty message", async () => {
    quotes.loadSales.mockResolvedValue(null);
    await expect(quoteChatService.list(me, "QCZX")).rejects.toMatchObject({ code: "not_found" });
    quotes.loadSales.mockImplementation(async (_c, quoteNumber) => ({ quoteNumber }) as never);
    await expect(quoteChatService.create(me, ROOT, { message: "  ", fileIds: [], mentionedUserIds: [] })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.createForCompany).not.toHaveBeenCalled();
  });

  const line = (over: object = {}) => ({ id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99", threadRef: ROOT, authorId: "u-me", createdAt: new Date(Date.now() - 30_000), struckAt: null, ...over }) as never;

  it("deletes the writer's own message within 2 minutes, from any revision", async () => {
    repo.getByIdForCompany.mockResolvedValue(line());
    repo.deleteWithFiles.mockResolvedValue(true);
    await quoteChatService.delete(me, `${ROOT}-R1`, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99");
    expect(repo.deleteWithFiles).toHaveBeenCalledWith("c1", ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99");
  });

  it("refuses the writer after 2 minutes and anyone else, and a message of another thread isn't found", async () => {
    repo.getByIdForCompany.mockResolvedValue(line({ createdAt: new Date(Date.now() - 130_000) }));
    await expect(quoteChatService.delete(me, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99")).rejects.toMatchObject({ code: "permission_denied" });
    repo.getByIdForCompany.mockResolvedValue(line({ authorId: "u-eva" }));
    await expect(quoteChatService.delete(me, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99")).rejects.toMatchObject({ code: "permission_denied" });
    repo.getByIdForCompany.mockResolvedValue(line({ threadRef: "QCZ-OTHER" }));
    await expect(quoteChatService.delete(me, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99")).rejects.toMatchObject({ code: "not_found" });
    expect(repo.deleteWithFiles).not.toHaveBeenCalled();
  });

  it("lets an admin and a superadmin delete anyone's message at any time, not a manager", async () => {
    repo.getByIdForCompany.mockResolvedValue(line({ authorId: "u-eva", createdAt: new Date(Date.now() - 86_400_000) }));
    repo.deleteWithFiles.mockResolvedValue(true);
    for (const role of ["admin", "superadmin"]) await quoteChatService.delete({ ...me, role }, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99");
    expect(repo.deleteWithFiles).toHaveBeenCalledTimes(2);
    await expect(quoteChatService.delete({ ...me, role: "manager" }, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("crosses out only the writer's own message, and it stays", async () => {
    repo.getByIdForCompany.mockResolvedValue(line({ createdAt: new Date(Date.now() - 86_400_000) }));
    await quoteChatService.strike(me, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99");
    expect(repo.updateForCompany).toHaveBeenCalledWith("7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99", "c1", { struckAt: expect.any(Date) });
    expect(repo.deleteWithFiles).not.toHaveBeenCalled();
    repo.getByIdForCompany.mockResolvedValue(line({ authorId: "u-eva" }));
    await expect(quoteChatService.strike(me, ROOT, "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c99")).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.updateForCompany).toHaveBeenCalledTimes(1);
  });
});

describe("files and mentions", () => {
  it("takes a file as large as the shipments chat does, and a file needs a name", () => {
    // 50 MiB of body, as /shipments/:shipmentId/attachments allows (base64 inflates bytes ~33%).
    const src = readFileSync(path.join(__dirname, "../../controllers/quoteChat.controller.ts"), "utf8");
    const upload = src.slice(src.indexOf("interface QuoteChatFileUploadRequest"), src.indexOf("quoteCommentUnread"));
    expect(upload).toMatch(/bodyLimit: 50 \* 1024 \* 1024/);
    expect(upload).toMatch(/fileName: string & MinLen<1>/);
    expect(upload).toMatch(/fileSize: number & Min<0>/);
  });

  it("each file gets a download link with a token", async () => {
    repo.listByThread.mockResolvedValue([{ id: "m1", companyId: "c1", threadRef: ROOT, quoteNumber: ROOT, authorId: "u-eva", message: "see file", createdAt: new Date() }] as never);
    repo.listChatFiles.mockResolvedValue([{ id: "f1", commentId: "m1", fileName: "plan.pdf", fileSize: 10, fileType: "application/pdf" }] as never);
    const [m] = await quoteChatService.list(me, ROOT);
    expect(m!.attachments[0]).toMatchObject({ id: "f1", fileName: "plan.pdf" });
    expect(m!.attachments[0]!.contentUrl).toMatch(/^\/sales-quote-chat-files\/f1\/content\?t=/);
  });

  it("the bell gets unread mentions and read ones of the last 7 days, saying which", async () => {
    repo.mentions.mockResolvedValue([
      { id: "a", threadRef: ROOT, quoteNumber: `${ROOT}-R1`, authorId: "u-eva", message: "@you", createdAt: new Date("2026-10-23T10:00:00Z"), readAt: new Date("2026-10-23T09:00:00Z") },
      { id: "b", threadRef: ROOT, quoteNumber: ROOT, authorId: "u-eva", message: "@you", createdAt: new Date("2026-10-20T10:00:00Z"), readAt: new Date("2026-10-21T09:00:00Z") },
    ] as never);
    const mentions = await quoteChatService.mentions(me);
    expect(repo.mentions).toHaveBeenCalledWith("c1", "u-me", READ_MENTION_KEEP_DAYS);
    expect(mentions.map((x) => [x.id, x.unread, x.quoteNumber, x.authorName])).toEqual([
      ["a", true, `${ROOT}-R1`, "eva@ourfuture.biz"],
      ["b", false, ROOT, "eva@ourfuture.biz"],
    ]);
  });
});

describe("a file for the next message", () => {
  const file = (contentBase64: string) => ({ fileName: "note.txt", fileSize: 0, fileType: "text/plain", contentBase64 });

  it("is refused in words when it is empty, before the storage is asked (SA30-1040)", async () => {
    await expect(quoteChatService.uploadFile(me, ROOT, file(""))).rejects.toMatchObject({ code: "invalid_argument", message: "The file is empty" });
    expect(quoteAttachmentBucket.upload).not.toHaveBeenCalled();
    expect(repo.createFile).not.toHaveBeenCalled();
  });

  it("is stored when it holds something", async () => {
    repo.createFile.mockResolvedValue({ id: "f1" } as never);
    await expect(quoteChatService.uploadFile(me, ROOT, file(Buffer.from("x").toString("base64")))).resolves.toEqual({ id: "f1" });
    expect(quoteAttachmentBucket.upload).toHaveBeenCalledTimes(1);
  });
});

describe("the link to a chat file", () => {
  afterEach(() => vi.useRealTimers());

  it("works for 5 minutes and no longer (owner's decision, 22 Dec 2026)", () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T10:00:00.000Z") });
    const token = decodeURIComponent(chatFileUrl("f1", "c1").split("?t=")[1]!);
    expect(companyOfChatFileToken(token, "f1")).toBe("c1");
    vi.setSystemTime(new Date("2026-12-22T10:04:59.000Z"));
    expect(companyOfChatFileToken(token, "f1")).toBe("c1");
    vi.setSystemTime(new Date("2026-12-22T10:05:01.000Z"));
    expect(companyOfChatFileToken(token, "f1")).toBeNull();
  });
});

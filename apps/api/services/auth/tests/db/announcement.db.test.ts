import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

// What only the database can show of the noticeboard: one press of Post stores one notice, of two edits at
// once one wins, and what "read it again" and joining the company leave to confirm. Run with the Encore runtime:
//   AUTH_DB_TESTS=1 encore test services/auth/tests/db
describe.skipIf(!process.env.AUTH_DB_TESTS)("the noticeboard in the database", () => {
  const setUp = async () => {
    const { db } = await import("../../db/db");
    const { companyTable } = await import("../../schemas/company.schema");
    const { userTable } = await import("../../schemas/user.schema");
    const { announcementTable } = await import("../../schemas/announcement.schema");
    const { announcementService } = await import("../../services/announcement.service");
    const slug = `board-${randomUUID()}`;
    const [company] = await db.insert(companyTable).values({ name: slug, slug }).returning();
    const companyID = company!.id;
    const person = async (role: string) => {
      const [user] = await db.insert(userTable).values({ companyId: companyID, email: `${randomUUID()}@test.local`, passwordHash: "x", role }).returning();
      return { userID: user!.id, companyID, role };
    };
    const announcedDaysAgo = (id: string, days: number) =>
      db.update(announcementTable).set({ announcedAt: new Date(Date.now() - days * 86_400_000) }).where(eq(announcementTable.id, id));
    return { person, announcedDaysAgo, board: announcementService, author: await person("manager"), reader: await person("user") };
  };
  const notice = { scope: "company", title: "Port closed", body: "Until Monday" };

  it("stores one notice for one press of Post, also when both arrive at once", async () => {
    const { board, author, reader } = await setUp();
    const postKey = randomUUID();
    const [first, second] = await Promise.all([board.create(author, { ...notice, postKey }), board.create(author, { ...notice, postKey })]);
    expect(second!.id).toBe(first!.id);
    expect((await board.create(author, { ...notice, postKey })).id).toBe(first!.id);
    // Without a key (a page loaded before it) each stands on its own.
    await board.create(author, notice);
    await board.create(author, notice);
    expect(await board.list(reader)).toMatchObject({ total: 3, viewer: { canPost: false } });
  });

  it("holds back the author's second try once somebody changed the notice the first one stored (DA31, fault 1)", async () => {
    const { board, author, person, reader } = await setUp();
    const admin = await person("admin");
    const postKey = randomUUID();
    const first = await board.create(author, { ...notice, postKey });
    expect((await board.list(author)).announcements[0]!.updatedAt).toBe(first.updatedAt);
    await board.update(admin, first.id, { body: "Until Friday", seenUpdatedAt: first.updatedAt });
    // The answer to the first try was lost: the second gives the version it was posted as.
    const again = await board.create(author, { ...notice, postKey });
    expect(again).toEqual(first);
    await board.update(author, again.id, { seenUpdatedAt: again.updatedAt });
    await expect(board.update(author, again.id, { body: "Until Sunday", seenUpdatedAt: again.updatedAt })).rejects.toMatchObject({
      code: "failed_precondition",
      details: { current: { body: "Until Friday" } },
    });
    expect((await board.list(reader)).announcements[0]).toMatchObject({ body: "Until Friday" });
  });

  it("lets one of two edits of the same version through", async () => {
    const { board, author, reader } = await setUp();
    const { id } = await board.create(author, notice);
    const seenUpdatedAt = (await board.list(author)).announcements[0]!.updatedAt;
    const results = await Promise.allSettled([
      board.update(author, id, { title: "Port open", seenUpdatedAt }),
      board.update(author, id, { title: "Port half open", seenUpdatedAt }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const won = results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<{ updatedAt: string }>;
    // The other one is told how the notice is now: the text that won, by whom, at the version it made.
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({
      code: "failed_precondition",
      details: { current: { title: expect.stringMatching(/^Port (half )?open$/), updatedAt: won.value.updatedAt, editedByName: expect.stringContaining("@test.local") } },
    });
    await board.update(author, id, { body: "Until Friday", seenUpdatedAt: won.value.updatedAt });
    const [shown] = (await board.list(reader)).announcements;
    expect(shown).toMatchObject({ body: "Until Friday", editedAt: expect.any(String), editedByName: expect.stringContaining("@test.local") });
  });

  it("is unread again, and announced anew, only when the editor asks for that", async () => {
    const { board, author, reader } = await setUp();
    const { id } = await board.create(author, notice);
    await board.markRead(reader, id);
    const shown = async () => (await board.list(reader)).announcements[0]!;
    const before = await shown();
    expect(before.unread).toBe(false);
    await board.update(author, id, { title: "Port shut" });
    expect(await shown()).toMatchObject({ unread: false, announcedAt: before.announcedAt });
    await board.update(author, id, { severity: "critical", readAgain: true });
    const after = await shown();
    expect(after).toMatchObject({ unread: true, readAt: null });
    expect(after.announcedAt > before.announcedAt).toBe(true);
    // A Read pressed under the old text confirms nothing.
    await expect(board.markRead(reader, id, before.announcedAt)).rejects.toThrow("to be read again");
    expect((await shown()).unread).toBe(true);
    expect((await board.readReceipts(author, id)).unread).toHaveLength(1);
    await board.markRead(reader, id, after.announcedAt);
    expect((await shown()).unread).toBe(false);
  });

  it("does not put the older notices on a new colleague, who still has the recent ones to confirm", async () => {
    const { board, author, reader, person, announcedDaysAgo } = await setUp();
    const old = await board.create(author, { ...notice, title: "Old" });
    await announcedDaysAgo(old.id, 20);
    await board.create(author, { ...notice, title: "Recent" });
    await board.markRead(reader, old.id);
    const newcomer = await person("user");
    await board.waiveEarlier(newcomer.companyID, newcomer.userID, null);
    // A second time (or for somebody who has read it) changes nothing.
    await board.waiveEarlier(newcomer.companyID, newcomer.userID, null);
    await board.waiveEarlier(reader.companyID, reader.userID, null);
    const { announcements } = await board.list(newcomer);
    expect(Object.fromEntries(announcements.map((a) => [a.title, a.unread]))).toEqual({ Old: false, Recent: true });
    expect(await board.readReceipts(author, old.id)).toMatchObject({ read: [{ email: expect.any(String) }], unread: [] });
  });
});

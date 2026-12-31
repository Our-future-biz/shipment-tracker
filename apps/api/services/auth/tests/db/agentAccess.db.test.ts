import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mail = vi.hoisted(() => ({ on: false, sent: true, texts: [] as string[] }));
vi.mock("../../../../lib/email", () => ({
  emailConfigured: () => mail.on,
  sendEmail: async ({ text }: { text: string }) => {
    mail.texts.push(text);
    return { sent: mail.sent, error: mail.sent ? null : "down" };
  },
}));

const FIRST = "first long test phrase";
const SECOND = "second long test phrase";
const office = { ip: "", ipTrusted: false };

// A handling agent's own password and its code at sign-in, on the real tables. Run with the Encore runtime:
//   AUTH_DB_TESTS=1 encore test services/auth/tests/db
describe.skipIf(!process.env.AUTH_DB_TESTS)("a handling agent's own password in the database", () => {
  beforeEach(() => Object.assign(mail, { on: false, sent: true, texts: [] }));

  async function setup() {
    const { eq } = await import("drizzle-orm");
    const { db } = await import("../../db/db");
    const { companyTable } = await import("../../schemas/company.schema");
    const { userTable } = await import("../../schemas/user.schema");
    const { agentPasswordLinkTable, agentSignInCodeTable } = await import("../../schemas/agentAccess.schema");
    const { authService } = await import("../../services/auth.service");
    const slug = `agent-${randomUUID()}`;
    const [company] = await db.insert(companyTable).values({ name: slug, slug }).returning();
    const [user] = await db.insert(userTable).values({ companyId: company!.id, email: `${randomUUID()}@test.local`, passwordHash: "", role: "agent", agentCustomerId: randomUUID() }).returning();
    const actor = { userID: randomUUID(), role: "manager" };
    const newLink = async () => (await authService.newPasswordLink(user!.id, company!.id, actor)).url.split("/").at(-1)!;
    const access = async () => (await authService.listUsers(company!.id, "manager")).find((u) => u.id === user!.id)?.access;
    const signIn = (password: string) => authService.login(user!.email, password, office);
    return { eq, db, userTable, agentPasswordLinkTable, agentSignInCodeTable, authService, company: company!, user: user!, actor, newLink, access, signIn };
  }

  it("is set through the link once, and only then does the account sign in", async () => {
    const { authService, user, company, newLink, access, signIn } = await setup();
    await expect(signIn("")).rejects.toThrow("Invalid email or password");
    const token = await newLink();
    expect(await access()).toMatchObject({ password: "none", lastSignedInAt: null, linkExpiresAt: expect.any(String) });
    expect(await authService.passwordLinkInfo(token)).toEqual({ email: user.email, ourCompany: company.name });
    // A password that breaks the rules leaves the link usable.
    await expect(authService.setPasswordByLink(token, "short")).rejects.toThrow("at least 12");
    await authService.setPasswordByLink(token, FIRST);
    await expect(authService.setPasswordByLink(token, SECOND)).rejects.toThrow("no longer valid");
    await expect(authService.passwordLinkInfo(token)).rejects.toThrow("no longer valid");
    expect((await signIn(FIRST)).token).toBeTruthy();
    expect(await access()).toMatchObject({ password: "own", linkExpiresAt: null, lastSignedInAt: expect.any(String) });
    // A warehouse hand's list of names says nothing of it.
    expect((await authService.listUsers(company.id, "warehouse"))[0]).not.toHaveProperty("access");
  });

  it("lets two uses of one link at the same moment set one password", async () => {
    const { authService, newLink } = await setup();
    const token = await newLink();
    const done = await Promise.allSettled([authService.setPasswordByLink(token, FIRST), authService.setPasswordByLink(token, SECOND)]);
    expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1);
  });

  it("ends with a new link: the password, the sessions and the link before", async () => {
    const { authService, newLink, signIn } = await setup();
    const first = await newLink();
    await authService.setPasswordByLink(first, FIRST);
    const session = (await signIn(FIRST)).token!;
    const second = await newLink();
    await expect(signIn(FIRST)).rejects.toThrow("Invalid email or password");
    await expect(authService.me(session)).rejects.toThrow();
    const third = await newLink();
    await expect(authService.setPasswordByLink(second, SECOND)).rejects.toThrow("no longer valid");
    await authService.setPasswordByLink(third, SECOND);
    expect((await signIn(SECOND)).token).toBeTruthy();
  });

  it("is refused through a link that is too old, or of a deactivated account, and for another company's user", async () => {
    const { eq, db, agentPasswordLinkTable, authService, user, company, actor, newLink } = await setup();
    const old = await newLink();
    await db.update(agentPasswordLinkTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(agentPasswordLinkTable.userId, user.id));
    await expect(authService.setPasswordByLink(old, FIRST)).rejects.toThrow("no longer valid");
    await expect(authService.newPasswordLink(user.id, randomUUID(), actor)).rejects.toThrow("User not found");
    const live = await newLink();
    await authService.deactivateUser(user.id, company.id, actor);
    await expect(authService.passwordLinkInfo(live)).rejects.toThrow("no longer valid");
    await expect(authService.setPasswordByLink(live, FIRST)).rejects.toThrow("no longer valid");
    for (const wrong of ["", "x", null]) await expect(authService.passwordLinkInfo(wrong)).rejects.toThrow("no longer valid");
  });

  it("is changed by the agent with the one it has, which signs it out elsewhere and goes on here", async () => {
    const { eq, db, userTable, authService, user, company, newLink, signIn } = await setup();
    await authService.setPasswordByLink(await newLink(), FIRST);
    const elsewhere = (await signIn(FIRST)).token!;
    const change = (current: string, next: string) => authService.changeOwnPassword(user.id, company.id, current, next);
    await expect(change("not this one at all", SECOND)).rejects.toThrow("current password is not right");
    await expect(change(FIRST, "short")).rejects.toThrow("at least 12");
    await expect(change(FIRST, FIRST)).rejects.toThrow("the one you have");
    const here = await change(FIRST, SECOND);
    expect((await authService.me(here)).id).toBe(user.id);
    await expect(authService.me(elsewhere)).rejects.toThrow();
    expect((await signIn(SECOND)).token).toBeTruthy();
    // Guesses are counted: after ten wrong ones even the right one waits.
    for (let i = 0; i < 9; i++) await expect(change("not this one at all", FIRST)).rejects.toThrow("not right");
    await expect(change("not this one at all", FIRST)).rejects.toThrow("Too many");
    await expect(change(SECOND, FIRST)).rejects.toThrow("Too many");
    // Nobody but an agent.
    await db.update(userTable).set({ role: "user", agentCustomerId: null }).where(eq(userTable.id, user.id));
    await expect(change(SECOND, FIRST)).rejects.toThrow("Only a handling agent");
  });

  describe("once the server can e-mail", () => {
    const codeIn = () => /code: (\d{6})/.exec(mail.texts.at(-1)!)![1]!;
    const wrongOf = (code: string) => (code === "111111" ? "222222" : "111111");
    async function withPassword() {
      const s = await setup();
      await s.authService.setPasswordByLink(await s.newLink(), FIRST);
      mail.on = true;
      return s;
    }

    it("the sign-in gives no session before the code, which works once", async () => {
      const { authService, access, signIn } = await withPassword();
      const answer = await signIn(FIRST);
      expect(answer).toEqual({ code: { token: expect.any(String), sentTo: expect.stringContaining("***@test.local") } });
      expect(await access()).toMatchObject({ lastSignedInAt: null });
      const code = codeIn();
      await expect(authService.loginWithCode(answer.code!.token, wrongOf(code))).rejects.toThrow("code is not right");
      expect((await authService.loginWithCode(answer.code!.token, ` ${code.slice(0, 3)} ${code.slice(3)}`)).token).toBeTruthy();
      await expect(authService.loginWithCode(answer.code!.token, code)).rejects.toThrow("code is not right");
      expect(await access()).toMatchObject({ lastSignedInAt: expect.any(String) });
    });

    it("a code is void after five wrong tries, ten minutes, a newer one or a new password", async () => {
      const { eq, db, agentSignInCodeTable, authService, user, newLink, signIn } = await withPassword();
      const ask = async () => ({ token: (await signIn(FIRST)).code!.token, code: codeIn() });
      const refused = (a: { token: string; code: string }) => expect(authService.loginWithCode(a.token, a.code)).rejects.toThrow("code is not right");
      const guessed = await ask();
      for (let i = 0; i < 5; i++) await refused({ ...guessed, code: wrongOf(guessed.code) });
      await refused(guessed);
      const old = await ask();
      await db.update(agentSignInCodeTable).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(agentSignInCodeTable.userId, user.id));
      await refused(old);
      const before = await ask();
      const newer = await ask();
      await refused(before);
      await newLink();
      await refused(newer);
    });

    it("a code that could not be sent refuses the sign-in, and the sixth e-mail in a row is not sent", async () => {
      const { signIn } = await withPassword();
      mail.sent = false;
      await expect(signIn(FIRST)).rejects.toThrow("could not be e-mailed");
      mail.sent = true;
      for (let i = 0; i < 4; i++) await signIn(FIRST);
      const before = mail.texts.length;
      await expect(signIn(FIRST)).rejects.toThrow("Too many");
      expect(mail.texts).toHaveLength(before);
    });

    it("the link is e-mailed as well; our own people sign in as before", async () => {
      const { eq, db, userTable, authService, user, company, actor, signIn } = await withPassword();
      const link = await authService.newPasswordLink(user.id, company.id, actor);
      expect(link.emailed).toBe(true);
      expect(mail.texts.at(-1)).toContain(link.url);
      await authService.setPasswordByLink(link.url.split("/").at(-1), SECOND);
      await db.update(userTable).set({ role: "user", agentCustomerId: null }).where(eq(userTable.id, user.id));
      expect((await signIn(SECOND)).token).toBeTruthy();
    });
  });
});

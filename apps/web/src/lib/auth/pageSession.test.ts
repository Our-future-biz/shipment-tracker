import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The browser's storage, as the tests' Node has none.
function fakeStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

// A page loaded: the modules come fresh, as they do with every page load.
const loadPage = async () => {
  vi.resetModules();
  const session = await import("./pageSession");
  const acting = await import("@/lib/actingCompany");
  return { ...session, ...acting };
};

const ANN = { token: "token-of-ann", company: "company-a" };

describe("the session a page works in", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the token it was loaded with when another tab signs out or signs in as someone else", async () => {
    localStorage.setItem("auth_token", "token-of-ann");
    const page = await loadPage();
    expect(page.sessionToken()).toBe("token-of-ann");
    localStorage.removeItem("auth_token");
    expect(page.sessionToken()).toBe("token-of-ann");
    localStorage.setItem("auth_token", "token-of-bob");
    expect(page.sessionToken()).toBe("token-of-ann");
    expect((await loadPage()).sessionToken()).toBe("token-of-bob");
  });

  it("takes the token of a sign-in in the page itself, and stores it for the next pages", async () => {
    const page = await loadPage();
    expect(page.sessionToken()).toBeNull();
    page.startSession("token-of-ann");
    expect(page.sessionToken()).toBe("token-of-ann");
    expect(localStorage.getItem("auth_token")).toBe("token-of-ann");
  });

  it("keeps for the login page that the session ended by itself, until a sign-in or a sign-out", async () => {
    vi.stubGlobal("sessionStorage", fakeStorage());
    localStorage.setItem("auth_token", "token-of-ann");
    const page = await loadPage();
    page.dropSessionToken({ pageStays: true });
    expect(page.sessionEndedNoted()).toBe(false);
    page.noteSessionEnded();
    const login = await loadPage();
    expect(login.sessionEndedNoted()).toBe(true);
    expect(login.unsavedWhenEnded()).toBe(false);
    page.noteSessionEnded(true);
    expect(login.sessionEndedNoted()).toBe(true);
    expect(login.unsavedWhenEnded()).toBe(true);
    login.startSession("token-of-ann");
    expect(login.sessionEndedNoted()).toBe(false);
    login.noteSessionEnded();
    login.dropSessionToken();
    expect(login.sessionEndedNoted()).toBe(false);
  });

  it("drops its token when its session ends, but not one another tab signed in with since", async () => {
    localStorage.setItem("auth_token", "token-of-ann");
    const page = await loadPage();
    page.sessionToken();
    page.dropSessionToken();
    expect(page.sessionToken()).toBeNull();
    expect(localStorage.getItem("auth_token")).toBeNull();

    localStorage.setItem("auth_token", "token-of-ann");
    const stale = await loadPage();
    stale.sessionToken();
    localStorage.setItem("auth_token", "token-of-bob");
    stale.dropSessionToken();
    expect(stale.sessionToken()).toBeNull();
    expect(localStorage.getItem("auth_token")).toBe("token-of-bob");
  });

  it("knows a page another user signed in over, from the same user's new sign-in and a sign-out", async () => {
    const jwt = (sub: string, n = 1) => `h.${btoa(JSON.stringify({ sub, n })).replace(/=+$/, "")}.s`;
    const page = await loadPage();
    page.startSession(jwt("ann"));
    expect(page.pageTakenByAnotherUser()).toBe(false);
    localStorage.setItem("auth_token", jwt("ann", 2));
    expect(page.pageTakenByAnotherUser()).toBe(false);
    localStorage.setItem("auth_token", jwt("bob"));
    expect(page.pageTakenByAnotherUser()).toBe(true);
    // Its session ended by a 401 before Bob signed in: still Ann's page.
    page.dropSessionToken({ pageStays: true });
    expect(page.pageTakenByAnotherUser()).toBe(true);
    localStorage.removeItem("auth_token");
    expect(page.pageTakenByAnotherUser()).toBe(false);
  });

  describe("the check of a stored session", () => {
    it("ends it only when the server refuses the token", async () => {
      const page = await loadPage();
      expect(page.sessionCheckOutcome(401)).toBe("ended");
      expect(page.sessionCheckOutcome(200)).toBe("valid");
    });

    it("keeps it when the server does not answer, or answers with an error of its own (a cold start)", async () => {
      const page = await loadPage();
      expect(page.sessionCheckOutcome(null)).toBe("unreachable");
      for (const status of [500, 502, 503, 504, 404]) expect(page.sessionCheckOutcome(status)).toBe("unreachable");
    });

    it("is made again as the user's own company when the one chosen to work as is refused", async () => {
      const page = await loadPage();
      expect(page.actingCompanyRefused(400, "company-gone")).toBe(true);
      expect(page.actingCompanyRefused(400, null)).toBe(false);
      for (const status of [200, 401, 503]) expect(page.actingCompanyRefused(status, "company-a")).toBe(false);
    });
  });

  describe("whether the storage still holds the page's session (its requests are sent, or held back and the page reloaded)", () => {
    it("holds it while nothing changed", async () => {
      const { sessionStillStored } = await loadPage();
      expect(sessionStillStored(ANN, ANN)).toBe(true);
      expect(sessionStillStored({ token: null, company: null }, { token: null, company: null })).toBe(true);
    });

    it("does not once another tab signed out, or signed in as anyone", async () => {
      const { sessionStillStored } = await loadPage();
      expect(sessionStillStored(ANN, { ...ANN, token: null })).toBe(false);
      expect(sessionStillStored(ANN, { ...ANN, token: "token-of-bob" })).toBe(false);
      // The login page, when another tab signs in.
      expect(sessionStillStored({ token: null, company: null }, { token: "token-of-ann", company: null })).toBe(false);
    });

    it("does not once another tab chose another company, or went back to the own one", async () => {
      const { sessionStillStored } = await loadPage();
      expect(sessionStillStored(ANN, { ...ANN, company: "company-b" })).toBe(false);
      expect(sessionStillStored(ANN, { ...ANN, company: null })).toBe(false);
    });

    it("does while the company stored is the one this page chose itself, before it is loaded again", async () => {
      const { sessionStillStored } = await loadPage();
      expect(sessionStillStored(ANN, { ...ANN, company: "company-b" }, { companyStoredHere: "company-b" })).toBe(true);
      expect(sessionStillStored(ANN, { ...ANN, company: null }, { companyStoredHere: null })).toBe(true);
      // Another tab chose yet another company after it.
      expect(sessionStillStored(ANN, { ...ANN, company: "company-c" }, { companyStoredHere: "company-b" })).toBe(false);
      // The exception is the company only: a sign-out elsewhere still holds the requests back.
      expect(sessionStillStored(ANN, { token: null, company: "company-b" }, { companyStoredHere: "company-b" })).toBe(false);
    });

    it("does when this page's sign-in could not be stored: no other tab ever had its token", async () => {
      const { sessionStillStored } = await loadPage();
      expect(sessionStillStored(ANN, { ...ANN, token: null }, { tokenShared: false })).toBe(true);
    });
  });

  describe("the storage as the page finds it", () => {
    it("holds the page's session while nobody changed it", async () => {
      localStorage.setItem("auth_token", "token-of-ann");
      localStorage.setItem("acting_company", "company-a");
      const page = await loadPage();
      expect(page.pageSessionChanged()).toBe(false);
      localStorage.setItem("sidebar-collapsed", "true");
      expect(page.pageSessionChanged()).toBe(false);
    });

    it("holds another session once another tab signed out or chose another company", async () => {
      localStorage.setItem("auth_token", "token-of-ann");
      localStorage.setItem("acting_company", "company-a");
      const page = await loadPage();
      localStorage.setItem("acting_company", "company-b");
      expect(page.pageSessionChanged()).toBe(true);
      localStorage.setItem("acting_company", "company-a");
      localStorage.removeItem("auth_token");
      expect(page.pageSessionChanged()).toBe(true);
    });

    it("holds this page's session still after its own switch, a sign-in or a sign-out in it", async () => {
      localStorage.setItem("auth_token", "token-of-ann");
      localStorage.setItem("acting_company", "company-a");
      const page = await loadPage();
      page.setActingCompanyId("company-b");
      expect(page.pageSessionChanged()).toBe(false);
      page.clearActingCompany();
      page.startSession("token-of-bob");
      expect(page.pageSessionChanged()).toBe(false);
      page.dropSessionToken();
      expect(page.pageSessionChanged()).toBe(false);
    });

    it("holds another session for a page Back brings from the browser's cache after its own switch", async () => {
      localStorage.setItem("auth_token", "token-of-ann");
      localStorage.setItem("acting_company", "company-a");
      const page = await loadPage();
      page.setActingCompanyId("company-b");
      // On its way out its last save still goes out as company A.
      expect(page.pageSessionChanged()).toBe(false);
      page.forgetChoiceStoredHere();
      expect(page.pageSessionChanged()).toBe(true);
      // Switched back since: the page is of the company chosen again.
      localStorage.setItem("acting_company", "company-a");
      expect(page.pageSessionChanged()).toBe(false);
    });

    it("tells whoever listens when a request found the session changed", async () => {
      const page = await loadPage();
      const listener = vi.fn();
      const unsubscribe = page.onPageSessionChange(listener);
      page.reportPageSessionChange();
      unsubscribe();
      page.reportPageSessionChange();
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });
});

describe("a page whose session ended, signed in again in another tab (SAL-0365, SAL-1307)", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  // A token as the server signs it: header.payload.signature, the payload naming the user in `sub`.
  const jwt = (sub: string, n = 1, claims: Record<string, string> = {}) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ sub, n, ...claims })).replace(/=+$/, "")}.sig${n}`;

  it("reads the user of a token, and nothing of what is no token", async () => {
    const { tokenUser } = await loadPage();
    expect(tokenUser(jwt("user-ann"))).toBe("user-ann");
    expect(tokenUser("token-of-ann")).toBeNull();
    expect(tokenUser("a.%%%.c")).toBeNull();
    expect(tokenUser(null)).toBeNull();
  });

  it("works on in the same user's new session, so Retry sends what was typed", async () => {
    localStorage.setItem("auth_token", jwt("user-ann", 1));
    const page = await loadPage();
    page.sessionToken();
    // The server refused the token (a 401): the session ends, the page stays with its unsaved changes.
    page.dropSessionToken({ pageStays: true });
    localStorage.setItem("auth_token", jwt("user-ann", 2));
    expect(page.pageSessionChanged()).toBe(false);
    expect(page.sessionToken()).toBe(jwt("user-ann", 2));
  });

  it("is loaded again into the same user's new session after a sign-out or a stored token refused as it loaded: it kept nothing typed", async () => {
    localStorage.setItem("auth_token", jwt("user-ann", 1));
    const page = await loadPage();
    page.sessionToken();
    page.dropSessionToken();
    localStorage.setItem("auth_token", jwt("user-ann", 2));
    expect(page.pageSessionChanged()).toBe(true);
    expect(page.sessionToken()).toBeNull();
  });

  it("is loaded again when somebody else signs in", async () => {
    localStorage.setItem("auth_token", jwt("user-ann", 1));
    const page = await loadPage();
    page.sessionToken();
    page.dropSessionToken({ pageStays: true });
    localStorage.setItem("auth_token", jwt("user-bob", 2));
    expect(page.pageSessionChanged()).toBe(true);
    expect(page.sessionToken()).toBeNull();
  });

  it("still holds its own session while it has not ended: a new sign-in elsewhere loads it again", async () => {
    localStorage.setItem("auth_token", jwt("user-ann", 1));
    const page = await loadPage();
    page.sessionToken();
    localStorage.setItem("auth_token", jwt("user-ann", 2));
    expect(page.pageSessionChanged()).toBe(true);
  });

  describe("found ended by another tab first (DA31, fault 3)", () => {
    // Two tabs of Ann's; something is typed in this one, and it can say that the session ended.
    const twoTabs = async ({ typed = true } = {}) => {
      localStorage.setItem("auth_token", jwt("user-ann", 1));
      const other = await loadPage();
      other.sessionToken();
      const page = await loadPage();
      page.sessionToken();
      const { dirtyScreens } = await import("@/lib/confirmLeave");
      if (typed) dirtyScreens.add("notice");
      const ended = vi.fn();
      page.onPageSessionEnd(ended);
      return { other, page, ended };
    };

    it("stays with what was typed, and works on in the same user's next sign-in", async () => {
      const { other, page, ended } = await twoTabs();
      other.dropSessionToken({ pageStays: true });
      expect(page.pageSessionChanged()).toBe(false);
      expect(page.pageSessionChanged()).toBe(false);
      expect(ended).toHaveBeenCalledOnce();
      expect(page.sessionToken()).toBeNull();
      expect(page.pageUser()).toBe("user-ann");
      localStorage.setItem("auth_token", jwt("user-ann", 2));
      expect(page.pageSessionChanged()).toBe(false);
      expect(page.sessionToken()).toBe(jwt("user-ann", 2));
    });

    it("is known as ended, not signed out, by a page with nothing typed: the login page says so (S-31b)", async () => {
      const { other, page } = await twoTabs({ typed: false });
      expect(page.endedInAnotherTab()).toBe(false);
      other.dropSessionToken({ pageStays: true });
      expect(page.pageSessionChanged()).toBe(true);
      expect(page.endedInAnotherTab()).toBe(true);
    });

    it("is no ended session when the other tab signed out", async () => {
      const { other, page } = await twoTabs({ typed: false });
      other.dropSessionToken();
      expect([page.pageSessionChanged(), page.endedInAnotherTab()]).toEqual([true, false]);
    });

    it("also when the other tab was refused as it loaded, and when the user signed in before this one looked", async () => {
      const { other, page, ended } = await twoTabs();
      other.dropSessionToken({ refused: true });
      localStorage.setItem("auth_token", jwt("user-ann", 2));
      expect(page.pageSessionChanged()).toBe(false);
      expect(page.sessionToken()).toBe(jwt("user-ann", 2));
      expect(ended).not.toHaveBeenCalled();
    });

    it("is loaded again after a sign-out there, when somebody else signs in, or with nothing typed", async () => {
      const signedOut = await twoTabs();
      signedOut.other.dropSessionToken();
      expect(signedOut.page.pageSessionChanged()).toBe(true);
      expect(signedOut.ended).not.toHaveBeenCalled();

      const taken = await twoTabs();
      taken.other.dropSessionToken({ pageStays: true });
      localStorage.setItem("auth_token", jwt("user-bob", 2));
      expect(taken.page.pageSessionChanged()).toBe(true);
      expect(taken.page.pageTakenByAnotherUser()).toBe(true);

      const blank = await twoTabs({ typed: false });
      blank.other.dropSessionToken({ pageStays: true });
      expect(blank.page.pageSessionChanged()).toBe(true);
    });

    it("keeps no token for it, only the signature of the refused one", async () => {
      const { other } = await twoTabs();
      other.dropSessionToken({ pageStays: true });
      expect(localStorage.getItem("refused_session")).toBe("sig1");
    });

    it("drops the refused token also when the storage is full", async () => {
      const { other } = await twoTabs();
      vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
      other.dropSessionToken({ pageStays: true });
      expect(localStorage.getItem("auth_token")).toBeNull();
    });
  });

  describe("a superadmin's page of a company chosen to work as", () => {
    const ann = (n: number, role = "superadmin") => jwt("user-ann", n, { role });
    // The page worked as company X, and the server refused its token: it stays with its unsaved changes.
    const endedAs = async (company: string) => {
      localStorage.setItem("auth_token", ann(1));
      localStorage.setItem("acting_company", company);
      const page = await loadPage();
      page.sessionToken();
      page.actingCompanyId();
      page.dropSessionToken({ pageStays: true });
      return page;
    };

    it("works on as that company in the same user's new sign-in, which chose none yet", async () => {
      const page = await endedAs("company-x");
      // The sign-in in a new tab drops the company chosen in this browser, then stores its token.
      localStorage.removeItem("acting_company");
      expect(page.pageSessionChanged()).toBe(false);
      localStorage.setItem("auth_token", ann(2));
      expect(page.pageSessionChanged()).toBe(false);
      expect(page.sessionToken()).toBe(ann(2));
      expect(page.actingCompanyId()).toBe("company-x");
    });

    it("is loaded again when another company is chosen there, at the sign-in or after it", async () => {
      const page = await endedAs("company-x");
      localStorage.setItem("acting_company", "company-y");
      localStorage.setItem("auth_token", ann(2));
      expect(page.pageSessionChanged()).toBe(true);
      expect(page.sessionToken()).toBeNull();

      const later = await endedAs("company-x");
      localStorage.removeItem("acting_company");
      localStorage.setItem("auth_token", ann(3));
      expect(later.pageSessionChanged()).toBe(false);
      localStorage.setItem("acting_company", "company-y");
      expect(later.pageSessionChanged()).toBe(true);
    });

    it("counts the user's own company chosen there after the page's one as another choice", async () => {
      const page = await endedAs("company-x");
      localStorage.removeItem("acting_company");
      localStorage.setItem("auth_token", ann(2));
      expect(page.pageSessionChanged()).toBe(false);
      localStorage.setItem("acting_company", "company-x");
      expect(page.pageSessionChanged()).toBe(false);
      localStorage.removeItem("acting_company");
      expect(page.pageSessionChanged()).toBe(true);
    });

    it("is loaded again when the user signing in is no superadmin any more: the server would not work as that company", async () => {
      const page = await endedAs("company-x");
      localStorage.removeItem("acting_company");
      localStorage.setItem("auth_token", ann(2, "admin"));
      expect(page.pageSessionChanged()).toBe(true);
      expect(page.sessionToken()).toBeNull();
    });
  });
});

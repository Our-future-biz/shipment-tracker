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

// A page loaded with Ann signed in, working as company A.
const loadPage = async () => {
  vi.resetModules();
  localStorage.setItem("auth_token", "token-of-ann");
  localStorage.setItem("acting_company", "company-a");
  const api = await import("./index");
  const session = await import("@/lib/auth/pageSession");
  const acting = await import("@/lib/actingCompany");
  return { ...api, ...session, ...acting };
};

const sentHeaders = (fetchMock: ReturnType<typeof vi.fn>) => new Headers((fetchMock.mock.calls[0]![1] as RequestInit).headers);

describe("a request of the page", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal("window", { location: { pathname: "/sales/quote/QCZ1", search: "?tab=costs", href: "/sales/quote/QCZ1?tab=costs" } });
    vi.stubGlobal("localStorage", fakeStorage());
    vi.stubGlobal("sessionStorage", fakeStorage());
    fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("goes out as the user and to the company the page was loaded with", async () => {
    const { authFetcher } = await loadPage();
    await authFetcher("http://api/quotes", { method: "PATCH" });
    const headers = sentHeaders(fetchMock);
    expect(headers.get("Authorization")).toBe("Bearer token-of-ann");
    expect(headers.get("X-Acting-Company")).toBe("company-a");
  });

  it.each([
    ["signs out", () => localStorage.removeItem("auth_token")],
    ["signs in as someone else", () => localStorage.setItem("auth_token", "token-of-bob")],
    ["chooses another company", () => localStorage.setItem("acting_company", "company-b")],
  ])("is not sent once another tab %s, and the page is told to load again", async (_, changeElsewhere) => {
    const page = await loadPage();
    const reload = vi.fn();
    page.onPageSessionChange(reload);
    changeElsewhere();
    await expect(page.authFetcher("http://api/quotes", { method: "PATCH" })).rejects.toMatchObject({ message: page.SESSION_CHANGED_MESSAGE });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalled();
  });

  it("still goes out as the company before after the page's own switch, until the page is loaded again", async () => {
    const { authFetcher, setActingCompanyId } = await loadPage();
    setActingCompanyId("company-b");
    await authFetcher("http://api/quotes", { method: "PATCH", keepalive: true });
    expect(sentHeaders(fetchMock).get("X-Acting-Company")).toBe("company-a");
  });

  it("leads only the user whose session ended back to the page", async () => {
    const token = `h.${btoa(JSON.stringify({ sub: "ann" })).replace(/=+$/, "")}.s`;
    vi.resetModules();
    localStorage.setItem("auth_token", token);
    const { authFetcher } = await import("./index");
    const { returnPathFor } = await import("@/lib/auth/returnTo");
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await authFetcher("http://api/quotes");
    expect(returnPathFor("bob")).toBeNull();
    expect(returnPathFor("ann")).toBe("/sales/quote/QCZ1?tab=costs");
  });

  it("ends the page's session on a 401 to its token, and keeps the page for its user alone", async () => {
    const { authFetcher } = await loadPage();
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await authFetcher("http://api/quotes");
    // The page's address stays out of the login page's, and is kept for its own user only.
    expect(window.location.href).toBe("/login");
    expect(localStorage.getItem("auth_token")).toBeNull();
  });

  // MJ30-2999 to MJ30-3001: what was typed went with the page, unsaid.
  it("stays open on a 401 while a screen holds unsaved changes and the page can say so", async () => {
    const page = await loadPage();
    const { dirtyScreens } = await import("@/lib/confirmLeave");
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const ended = vi.fn();
    page.onPageSessionEnd(ended);
    dirtyScreens.add("master-job-containers");
    await page.authFetcher("http://api/bell");
    expect(ended).toHaveBeenCalledOnce();
    expect(window.location.href).toBe("/sales/quote/QCZ1?tab=costs");
    expect(page.sessionToken()).toBeNull();
  });

  it.each([
    ["a read, nothing typed", "GET", false, false],
    ["a read while a field holds something typed", "GET", true, true],
    ["a save", "PATCH", false, true],
  ])("tells the login page whether something was not saved: %s", async (_, method, typed, noted) => {
    const page = await loadPage();
    const { typedChecks } = await import("@/lib/confirmLeave");
    typedChecks.add(() => typed);
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await page.authFetcher("http://api/quotes", { method });
    expect(window.location.href).toBe("/login");
    expect(page.sessionEndedNoted()).toBe(true);
    expect(page.unsavedWhenEnded()).toBe(noted);
  });

  // A token as the server signs it, naming its user in `sub`: the page takes over only that user's next sign-in.
  const jwt = (sub: string, n: number) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ sub, n })).replace(/=+$/, "")}.sig${n}`;

  it("takes over the same user's next sign-in after each 401, not only the first", async () => {
    vi.resetModules();
    localStorage.setItem("auth_token", jwt("ann", 1));
    const api = await import("./index");
    const session = await import("@/lib/auth/pageSession");
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    await api.authFetcher("http://api/quotes");
    expect(session.sessionToken()).toBeNull();

    // Ann signs in again in another tab: the page works on in that session...
    localStorage.setItem("auth_token", jwt("ann", 2));
    expect(session.pageSessionChanged()).toBe(false);
    // ...until that one ends too: its 401 ends it again, and the next sign-in is taken over as well.
    await api.authFetcher("http://api/quotes");
    expect(session.sessionToken()).toBeNull();
    expect(localStorage.getItem("auth_token")).toBeNull();
    localStorage.setItem("auth_token", jwt("ann", 3));
    expect(session.pageSessionChanged()).toBe(false);
    expect(session.sessionToken()).toBe(jwt("ann", 3));
  });

  it("ends nothing on a late 401 of a token the page has left since", async () => {
    vi.resetModules();
    localStorage.setItem("auth_token", jwt("ann", 1));
    const api = await import("./index");
    const session = await import("@/lib/auth/pageSession");
    let answer!: (res: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const late = api.authFetcher("http://api/quotes");
    session.dropSessionToken({ pageStays: true });
    localStorage.setItem("auth_token", jwt("ann", 2));
    expect(session.pageSessionChanged()).toBe(false);
    answer(new Response("{}", { status: 401 }));
    await late;
    expect(session.sessionToken()).toBe(jwt("ann", 2));
    expect(localStorage.getItem("auth_token")).toBe(jwt("ann", 2));
  });
});

describe("the error shown for a refused request", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { location: { pathname: "/customers/1", href: "/customers/1" } });
    vi.stubGlobal("localStorage", fakeStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads Encore's too-long text as a plain sentence (CDB#16)", async () => {
    const { APIError, ErrCode, apiErrorMessage } = await loadPage();
    const err = new APIError(400, {
      code: ErrCode.InvalidArgument,
      message: "unable to decode request body: invalid value: length too long (got 308, expected at most 300) at line 1 column 325",
    });
    // Encore's figures are bytes, not the characters the field counts: the sentence names none.
    expect(apiErrorMessage(err)).toBe("A text is too long for the server (a letter with a diacritic counts twice). Shorten it and try again.");
  });

  it.each([
    ["request body: companyName: length too long (got 308, expected at most 300) at line 1 column 325", "The company name is too long for the server (a letter with a diacritic counts twice). Shorten it and try again."],
    ["request body: fileName: length too long (got 260, expected at most 255) at line 1 column 300", "The file's name is too long for the server (a letter with a diacritic counts twice). Shorten it and try again."],
    ["query string: search: length too long (got 201, expected at most 200)", "The searched text is too long for the server (a letter with a diacritic counts twice). Shorten it and try again."],
    ["query string: via: length too long (got 201, expected at most 200)", "A text is too long for the server (a letter with a diacritic counts twice). Shorten it and try again."],
    ["request body: containers: length too long (got 21, expected at most 20) at line 1 column 900", "Too many container lines at once: at most 20 are taken."],
    ["request body: shipmentIds: length too long (got 501, expected at most 500) at line 1 column 19500", "Too many shipments at once: at most 500 are taken."],
    ["request body: fromShipmentIds: length too long (got 501, expected at most 500) at line 1 column 19500", "Too many shipments at once: at most 500 are taken."],
  ])("names what is too long: %s", async (message, shown) => {
    const { APIError, ErrCode, apiErrorMessage } = await loadPage();
    expect(apiErrorMessage(new APIError(400, { code: ErrCode.InvalidArgument, message: `unable to decode ${message}` }))).toBe(shown);
  });

  it("says that a file can't be read any more, and that a request is too large", async () => {
    const { APIError, ErrCode, TOO_LARGE_MESSAGE, apiErrorMessage } = await loadPage();
    const { FileUnreadableError } = await import("@/lib/files");
    const unreadable = new FileUnreadableError();
    expect(apiErrorMessage(unreadable)).toBe(unreadable.message);
    expect(apiErrorMessage(new APIError(400, { code: ErrCode.InvalidArgument, message: "unable to decode request body: length limit exceeded" }))).toBe(TOO_LARGE_MESSAGE);
  });

  it("keeps every other message as the server wrote it", async () => {
    const { APIError, ErrCode, apiErrorMessage } = await loadPage();
    expect(apiErrorMessage(new APIError(404, { code: ErrCode.NotFound, message: "quote QCZ1 not found" }))).toBe("quote QCZ1 not found");
    expect(apiErrorMessage(new APIError(400, { code: ErrCode.InvalidArgument, message: "unable to decode request body: unexpected end of JSON input" }))).toBe(
      "unable to decode request body: unexpected end of JSON input",
    );
    expect(apiErrorMessage(new Error("offline"))).toBe("the server could not be reached");
  });
});

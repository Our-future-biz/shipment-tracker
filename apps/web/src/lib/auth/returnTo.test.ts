import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { safeReturnPath } from "./returnTo";

describe("the address a sign-in may lead back to", () => {
  it("is a page of the app, with its search", () => {
    for (const path of ["/invoicing/?shipment=1&tab=documents", "/customers?q=a//b\\c", "/sales/quote/A%2F1", "/x#top"]) expect(safeReturnPath(path), path).toBe(path);
    expect(safeReturnPath("/a/../customers")).toBe("/customers");
  });

  it("is never another site, however it is written", () => {
    const hidden = [
      "//evil.example", "https://evil.example", "javascript:alert(1)", "evil.example", "/\\evil.example", "\\\\evil.example", "/x\\\\evil.example",
      "/.//evil.example", "/x/..//evil.example", "/%2e//evil.example", "/%2E%2e//evil.example", "/./\\evil.example",
      "/%2Fevil.example", "/%2f%2fevil.example", "/%5cevil.example", "/x/..%2F%2Fevil.example", "/x//evil.example",
      "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/x\u0000", "/x\u007f",
    ];
    for (const path of hidden) expect(safeReturnPath(path), JSON.stringify(path)).toBeNull();
  });

  it("is neither the login page, the plain address nor one too long to be a page's", () => {
    for (const path of ["", "/", "/.", "/login", "/login/?next=/x", "/x/../login"]) expect(safeReturnPath(path), path).toBeNull();
    expect(safeReturnPath(`/customers?q=${"a".repeat(1900)}`)).not.toBeNull();
    expect(safeReturnPath(`/customers?q=${"a".repeat(5000)}`)).toBeNull();
  });
});

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

describe("whose the kept page is", () => {
  it("is the stored sign-in's in a browser that noted nobody yet", async () => {
    const token = (id: string) => `h.${btoa(JSON.stringify({ sub: id, userID: id, userId: id, id }))}.s`;
    localStorage.setItem("auth_token", token("ann"));
    const page = await loadPage();
    page.keepReturnPath(PAGE);
    expect(page.returnPathFor("bob")).toBeNull();
    expect(page.returnPathFor("ann")).toBe(PAGE);
  });

  const PAGE = "/customers/?q=TESTA";
  // A page loaded anew (a reload, the browser's Back): only the storages stay.
  const loadPage = () => {
    vi.resetModules();
    return import("./returnTo");
  };
  beforeEach(() => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("localStorage", fakeStorage());
    vi.stubGlobal("sessionStorage", fakeStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is anybody's in a browser nobody signed in in, as a link from an e-mail", async () => {
    const page = await loadPage();
    page.keepReturnPath(PAGE);
    expect(page.returnPathFor("ann")).toBe(PAGE);
    page.dropReturnPath();
    expect(page.returnPathFor("ann")).toBeNull();
  });

  it("is Ann's alone when her other tab, or Back, is loaded again after she signed out", async () => {
    (await loadPage()).rememberUser("ann");
    const page = await loadPage();
    page.keepReturnPath(PAGE);
    // Bob signs in in another tab: the page kept here does not become his.
    page.rememberUser("bob");
    const again = await loadPage();
    expect(again.returnPathFor("bob")).toBeNull();
    expect(again.returnPathFor("ann")).toBe(PAGE);
  });

  it("is the user's whose session ran out, not of the next one to sign in", async () => {
    const page = await loadPage();
    page.keepReturnPath(PAGE, "ann");
    expect(page.returnPathFor("bob")).toBeNull();
    expect(page.returnPathFor("ann")).toBe(PAGE);
  });

  it("is forgotten by a sign-out in the page itself", async () => {
    const page = await loadPage();
    page.keepReturnPath(PAGE, "ann");
    page.forgetReturnPath();
    page.keepReturnPath(PAGE, "ann");
    expect(page.returnPathFor("ann")).toBeNull();
  });

  it("is checked again when read, and nothing when the storage is refused or holds something else", async () => {
    const page = await loadPage();
    for (const kept of ['{"path":"/.//evil.example","owner":null}', '{"path":"/x"}', "nonsense", "7", "null"]) {
      sessionStorage.setItem("return_to", kept);
      expect(page.returnPathFor("ann"), kept).toBeNull();
    }
    vi.stubGlobal("sessionStorage", undefined);
    page.keepReturnPath(PAGE);
    expect(page.returnPathFor("ann")).toBeNull();
  });
});

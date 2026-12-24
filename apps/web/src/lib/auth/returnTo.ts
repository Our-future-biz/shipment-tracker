// The page a person was on its way to when they had to sign in - a link from an e-mail opened signed out, or
// a session that ran out - so the sign-in leads there. It is kept in this tab's storage, not in the login
// page's address, with the user it belongs to: the page one user left, and what they searched for on it, is
// never shown or opened to the next one at the same computer.

import { tokenUser } from "./pageSession";

const KEY = "return_to";
const LAST_USER_KEY = "last_user";
const MAX_LENGTH = 2000;
// Stands in for the app's own address: only the path is looked at.
const HERE = "http://app.invalid";

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key) || null;
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Storage full or refused (private window): the sign-in leads to the first page.
  }
}

const tab = () => sessionStorage;
const browser = () => localStorage;

/**
 * The page of this app `path` leads to, as a browser resolves it, or null: never another site (a dot segment or
 * a backslash can hide one: "/.//host", "/\host"), and never the login page itself.
 */
export function safeReturnPath(path: string): string | null {
  // A browser drops tabs and line breaks before it reads an address.
  if (path.length > MAX_LENGTH || !path.startsWith("/") || /[\u0000-\u001f\u007f]/.test(path)) return null;
  let url: URL;
  try {
    url = new URL(path, HERE);
  } catch {
    return null;
  }
  if (url.origin !== HERE) return null;
  // An encoded slash is one to a server that decodes it: "/%2Fhost" would be "//host".
  if (/[\\/]{2}/.test(url.pathname.replace(/%2f/gi, "/").replace(/%5c/gi, "\\"))) return null;
  const page = url.pathname.replace(/\/+$/, "");
  return page === "" || page === "/login" ? null : url.pathname + url.search + url.hash;
}

// Who last worked in this browser as this page was loaded, read then as the page's token is: a page opened
// signed out is taken for theirs, even when somebody else signs in in another tab a moment later.
// Not noted yet in this browser (last used before it was): the user the stored sign-in names.
const lastUserAtLoad = typeof window === "undefined" ? null : (read(browser, LAST_USER_KEY) ?? tokenUser(read(browser, "auth_token")));

/** The user signed in in this browser: whose the next page opened signed out is. */
export function rememberUser(userId: string): void {
  write(browser, LAST_USER_KEY, userId);
}

// Set by a sign-out in this page: its page is not come back to.
let signedOut = false;

/** Keeps `path` for the sign-in of `owner` - by default whoever last worked in this browser, anybody when nobody did. */
export function keepReturnPath(path: string, owner: string | null = lastUserAtLoad): void {
  const safe = signedOut ? null : safeReturnPath(path);
  write(tab, KEY, safe && JSON.stringify({ path: safe, owner }));
}

/** The page kept for the user who signed in, or null: none, or another user's. */
export function returnPathFor(userId: string): string | null {
  try {
    const kept: unknown = JSON.parse(read(tab, KEY) ?? "null");
    if (typeof kept !== "object" || kept === null) return null;
    const { path, owner } = kept as { path?: unknown; owner?: unknown };
    if (typeof path !== "string" || (owner !== null && owner !== userId)) return null;
    return safeReturnPath(path);
  } catch {
    return null;
  }
}

/** The kept page was reached, or is given up. */
export function dropReturnPath(): void {
  write(tab, KEY, null);
}

/** A sign-out in this page: whoever signs in next starts on their own first page. */
export function forgetReturnPath(): void {
  signedOut = true;
  dropReturnPath();
}

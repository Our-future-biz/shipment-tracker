// The session this page works in: the signed-in user's token and the company a superadmin chose to
// work as (lib/actingCompany). Both are kept in the browser's storage, which every tab shares, but
// each page reads them once, when it loads, and keeps its own copy: its screens, its cache and the
// saves it still has to send are of that user and that company. A sign-out and sign-in, or another
// company chosen, in another tab changes the storage only. This page then sends nothing more - every
// request first checks the storage still holds its session, as a page asleep or restored from the
// browser's cache may have missed the change - and is loaded again (components/SessionChangedNotice).

import { ACTING_COMPANY_KEY, actingCompanyId, actingCompanyStoredHere } from "@/lib/actingCompany";
import { dirtyScreens } from "@/lib/confirmLeave";

const KEY = "auth_token";

// What the storage holds under a key; undefined when it cannot be read at all (storage refused).
function readStorage(key: string): string | null | undefined {
  try {
    return localStorage.getItem(key) || null;
  } catch {
    return undefined;
  }
}

// This page's copy of the token: read from the storage when the page loads, then changed only by a
// sign-in or a sign-out in this page.
let pageToken: string | null | undefined = typeof window === "undefined" ? undefined : (readStorage(KEY) ?? null);

// The user whose session a request's 401 ended while the page stays (lib/api's authFetcher): a quote
// page keeps what was typed and says "sign in again (in a new tab), then Retry". A sign-in of that same
// user in another tab is then this page's session again; anybody else's still makes the page load
// again (SAL-0365, SAL-1307). A sign-out, or a stored token the server refused as the page loaded,
// leaves nothing typed to keep: the page is loaded again into the next session, as before.
let endedUser: string | null = null;

// A sign-in stores no company to work as (lib/auth/AuthContext's login): while this page waits for its user's
// sign-in, and once it took one over until a company is chosen there, none stored is nothing chosen yet. The
// page goes on as the company it was loaded with, as its unsaved changes are that company's. A company chosen
// there since counts as before: another one loads the page again.
let noneChosenYet = false;

// Kept in the browser: which token the server refused last (its signature alone, no use to anybody). The first tab
// to find it so takes the token out of the storage, and the others would take that for a sign-out there.
const REFUSED_KEY = "refused_session";
const signatureOf = (token: string): string => token.slice(token.lastIndexOf(".") + 1);
function noteRefused(token: string): void {
  try {
    localStorage.setItem(REFUSED_KEY, signatureOf(token));
  } catch {
    // Storage full: the other tabs take it for a sign-out here.
  }
}

// Kept in the tab, as the login page is often another page load: the session the page had ended by itself
// (the server refused its token), so the login page says so. A sign-out, or a session again, takes it away.
const ENDED_KEY = "session_ended";

/** Notes that the server ended this page's session; called after dropSessionToken. `unsaved`: something typed went with it. */
export function noteSessionEnded(unsaved = false): void {
  try {
    sessionStorage.setItem(ENDED_KEY, unsaved ? "unsaved" : "1");
  } catch {
    // Storage refused: the login page opens without the reason.
  }
}

/** Whether the login page opened because the session ended by itself. */
export function sessionEndedNoted(): boolean {
  try {
    return sessionStorage.getItem(ENDED_KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether something typed was not saved when the session ended by itself. */
export function unsavedWhenEnded(): boolean {
  try {
    return sessionStorage.getItem(ENDED_KEY) === "unsaved";
  } catch {
    return false;
  }
}

/** The page has a session, or was signed out on purpose. */
export function clearSessionEndedNote(): void {
  try {
    sessionStorage.removeItem(ENDED_KEY);
  } catch {
    // Storage refused: nothing was noted.
  }
}

/**
 * The user a token is of: the `sub` of its payload, read without checking the signature - only the
 * server trusts a token, this only tells whether the token another tab stored is the same person's.
 * Null for anything that cannot be read so.
 */
export function tokenUser(token: string | null | undefined): string | null {
  const sub = tokenClaim(token, "sub");
  return typeof sub === "string" && sub ? sub : null;
}

// One value of a token's payload, read as tokenUser reads its user.
function tokenClaim(token: string | null | undefined, name: string): unknown {
  const payload = token?.split(".")[1];
  if (!payload) return undefined;
  try {
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    return JSON.parse(json)?.[name];
  } catch {
    return undefined;
  }
}

// False when this page's sign-in could not be stored (storage full or refused): no other tab ever
// had that token, so what the storage holds says nothing about it.
let tokenShared = true;

/** The token this page signs its requests with: the one stored when it loaded, or the one it signed in with since. */
export function sessionToken(): string | null {
  if (typeof window === "undefined") return null;
  if (pageToken === undefined) pageToken = readStorage(KEY) ?? null;
  return pageToken;
}

/** A sign-in in this page: the token is this page's, and the next pages' too. */
export function startSession(token: string): void {
  pageToken = token;
  endedUser = null;
  noneChosenYet = false;
  clearSessionEndedNote();
  try {
    localStorage.setItem(KEY, token);
    tokenShared = true;
  } catch {
    // Storage full or refused (private window): the session lasts while this page does.
    tokenShared = false;
  }
}

/**
 * This page's session is over: signed out, or refused by the server. The stored token goes with it
 * only while it is still this page's - one another tab signed in with since is that tab's session.
 * `pageStays`: a request's 401 on a page that keeps what was typed, whose user's next sign-in in
 * another tab it takes over (pageSessionChanged); a sign-out or a refused restore does not.
 * `refused`: the server ended it, which the other tabs are told (takeSessionEndedElsewhere).
 */
export function dropSessionToken({ pageStays = false, refused = pageStays }: { pageStays?: boolean; refused?: boolean } = {}): void {
  const mine = sessionToken();
  endedUser = pageStays ? (tokenUser(mine) ?? endedUser) : null;
  noneChosenYet = false;
  pageToken = null;
  clearSessionEndedNote();
  try {
    if (localStorage.getItem(KEY) === mine) {
      // Before the token goes: another tab sees them in this order.
      if (refused && mine) noteRefused(mine);
      localStorage.removeItem(KEY);
    }
  } catch {
    // Storage refused: there is nothing stored to drop.
  }
}

/** What the check of a stored session (/auth/me) found out. */
export type SessionCheck = "valid" | "ended" | "unreachable";

/**
 * What the check's answer says, by its HTTP status (null: no answer came - no connection, or it took
 * too long). Only a 401 ends the session; a server that does not answer, or answers with an error
 * of its own (starting up, down, a gateway's error page), says nothing about it.
 */
export function sessionCheckOutcome(status: number | null): SessionCheck {
  if (status === 401) return "ended";
  return status !== null && status >= 200 && status < 300 ? "valid" : "unreachable";
}

/**
 * Whether the check was refused for the company the page works as: the server answers 400 to every request
 * naming a company that does not exist, so with none named the same session is checked again.
 */
export function actingCompanyRefused(status: number, chosen: string | null): boolean {
  return status === 400 && chosen !== null;
}

/** A session: the token and the company to work as (null: the user's own). */
export interface SessionCopy {
  token: string | null;
  company: string | null;
}

/** What this page itself did to the storage, which may then differ from what the page sends. */
export interface StoredHere {
  /** The company choice this page stored itself (the switcher, just before the page is loaded again); undefined for none. */
  companyStoredHere?: string | null;
  /** False when this page's sign-in could not be stored. */
  tokenShared?: boolean;
  /** True when no company stored is nothing chosen yet: the page waits for its user's sign-in elsewhere, or took one over. */
  noneChosenYet?: boolean;
}

/**
 * Whether the storage still holds the session the page works in, so its requests may go out: the
 * same token - none stored is a sign-out elsewhere, another one a sign-in elsewhere - and the same
 * company to work as. The one exception is a company this page stored itself: the switcher stores
 * the choice and then loads the page again, and what the page sends as it goes (a quote's last
 * change) still goes out as the company it was typed in.
 */
export function sessionStillStored(page: SessionCopy, stored: SessionCopy, here: StoredHere = {}): boolean {
  const sameToken = here.tokenShared === false || stored.token === page.token;
  const sameCompany =
    stored.company === page.company ||
    (here.companyStoredHere !== undefined && stored.company === here.companyStoredHere) ||
    (here.noneChosenYet === true && stored.company === null);
  return sameToken && sameCompany;
}

/** Why a request of a page whose session changed in another tab was not sent (lib/api's authFetcher). */
export const SESSION_CHANGED_MESSAGE = "your session changed in another tab - the page is loaded again";

// The server ended this page's session, and another tab found it first and took the token away: a page with unsaved
// changes that can say so (components/SessionChangedNotice) stays with them, as if its own request had been refused.
function takeSessionEndedElsewhere(stored: string | null): void {
  const mine = sessionToken();
  if (mine === null || stored === mine || readStorage(REFUSED_KEY) !== signatureOf(mine)) return;
  if (dirtyScreens.size === 0 || endListeners.size === 0) return;
  dropSessionToken({ pageStays: true });
  // Signed in again since: nothing is left to say, or the page is another user's now.
  if (stored === null) reportPageSessionEnd();
}

/** Whether the server ended this page's session, as another tab found: the page loaded again opens the login page, which says so. */
export function endedInAnotherTab(): boolean {
  const mine = sessionToken();
  return mine !== null && readStorage(KEY) === null && readStorage(REFUSED_KEY) === signatureOf(mine);
}

/**
 * Whether the storage now holds another session than the one this page works in: another tab
 * signed out, signed in or chose another company. False when the storage cannot be read: nothing
 * is shared with other tabs then.
 */
export function pageSessionChanged(): boolean {
  if (typeof window === "undefined") return false;
  const token = readStorage(KEY);
  const company = readStorage(ACTING_COMPANY_KEY);
  if (token === undefined || company === undefined) return false;
  takeSessionEndedElsewhere(token);
  const waiting = sessionToken() === null && endedUser !== null;
  if (company !== null) noneChosenYet = false;
  // This page's session ended and the same user signed in again in another tab, for the same
  // company - or, for a page of a company chosen to work as, for none yet, as every sign-in starts,
  // while the user is still a superadmin: the page works on in that session, as the company it was
  // loaded with, so its Retry sends what is still unsaved.
  const companyKept = company === actingCompanyId() || (company === null && tokenClaim(token, "role") === "superadmin");
  if (waiting && token !== null && tokenUser(token) === endedUser && companyKept) {
    pageToken = token;
    tokenShared = true;
    endedUser = null;
    noneChosenYet = company === null;
    clearSessionEndedNote();
  }
  return !sessionStillStored(
    { token: sessionToken(), company: actingCompanyId() },
    { token, company },
    { companyStoredHere: actingCompanyStoredHere(), tokenShared, noneChosenYet: waiting || noneChosenYet },
  );
}

/** The user this page is of, also once its session ended while the page stays; null for nobody. */
export const pageUser = (): string | null => tokenUser(sessionToken()) ?? endedUser;

/** Whether the session stored now is another user's than this page's: its address is not theirs to be loaded with. */
export function pageTakenByAnotherUser(): boolean {
  const mine = pageUser();
  const now = tokenUser(readStorage(KEY));
  return mine !== null && now !== null && mine !== now;
}

// Whoever shows that the session changed and loads the page again (components/SessionChangedNotice).
const changeListeners = new Set<() => void>();

/** Calls `listener` when a request finds the page's session changed; returns the unsubscribe. */
export function onPageSessionChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** Tells the listeners the page's session changed (a request found it so, and was not sent). */
export function reportPageSessionChange(): void {
  changeListeners.forEach((listener) => listener());
}

// Whoever keeps a page with unsaved changes open once its session ended (components/SessionChangedNotice).
const endListeners = new Set<() => void>();

/** Calls `listener` when the session ended on a page that stays for its unsaved changes; returns the unsubscribe. */
export function onPageSessionEnd(listener: () => void): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

/** Tells the listeners the session ended and the page stays; false when nobody is there to say so. */
export function reportPageSessionEnd(): boolean {
  endListeners.forEach((listener) => listener());
  return endListeners.size > 0;
}

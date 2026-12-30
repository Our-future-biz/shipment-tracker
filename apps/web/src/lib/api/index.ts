import Client, { APIError, ErrCode, isAPIError } from "./client";
import { withActingCompany } from "@/lib/actingCompany";
import { keepReturnPath } from "@/lib/auth/returnTo";
import { dirtyScreens, somethingUnsaved } from "@/lib/confirmLeave";
import { FileUnreadableError } from "@/lib/files";
import { SESSION_CHANGED_MESSAGE, dropSessionToken, noteSessionEnded, pageSessionChanged, reportPageSessionChange, reportPageSessionEnd, sessionToken, tokenUser } from "@/lib/auth/pageSession";

export const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4001";

/**
 * A file link the browser opens itself (<a href>, <img src>): the API returns `contentUrl` as a
 * relative path carrying a short-lived signed token, so no auth header is needed. `download`
 * asks for it as a download instead of inline.
 */
export const apiFileUrl = (contentUrl: string, download = false): string =>
  `${API_BASE}${contentUrl}${download ? `${contentUrl.includes("?") ? "&" : "?"}download=1` : ""}`;

// A 401 on a request that carried the token: the session is over (expired, signed out everywhere
// by a new password, or the user was deactivated). The token is dropped and the login page opened
// once per token, instead of every screen failing on its own. A late 401 of a token the page has
// left since (it took over the same user's new sign-in, lib/auth/pageSession) ends nothing: only
// the token the page works with now can end its session - again, when that one ends too.
// A page whose screen holds unsaved changes (useUnsavedGuard) stays open instead: a sign-in of the same
// user in another tab is its session again, so they can still be saved (components/SessionChangedNotice).
// A field being typed in, or the save that was refused (`write`), can't be kept so: the login page names it.
let endedToken: string | null = null;
function endSession(token: string, write: boolean): void {
  if (endedToken === token || sessionToken() !== token) return;
  endedToken = token;
  dropSessionToken({ pageStays: true });
  if (window.location.pathname.startsWith("/login")) return;
  keepReturnPath(window.location.pathname + window.location.search, tokenUser(token) ?? "");
  if (dirtyScreens.size > 0 && reportPageSessionEnd()) return;
  noteSessionEnded(write || somethingUnsaved());
  window.location.href = "/login";
}

/** Why a request of a page whose session changed in another tab was not sent. */
export { SESSION_CHANGED_MESSAGE };

// Attach the logged-in user's bearer token so authenticated endpoints can
// derive the actor (e.g. who deleted a shipment) server-side - and a superadmin's choice of the
// company to work as (lib/actingCompany), which the server ignores for anyone else. Both are this
// page's own copies (lib/auth/pageSession), never what another tab stored since: a save of this
// page goes out as the user, and to the company, it was made by - or, once the storage holds
// another session (a sign-out, a sign-in or another company in another tab, which a page asleep or
// restored from the browser's cache may not have heard of), not at all: the page is loaded again.
// Exported for its test.
export const authFetcher: typeof fetch = async (input, init) => {
  if (pageSessionChanged()) {
    reportPageSessionChange();
    throw new APIError(409, { code: ErrCode.FailedPrecondition, message: SESSION_CHANGED_MESSAGE });
  }
  const headers = new Headers(init?.headers);
  const token = sessionToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
    withActingCompany(headers);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401 && token) endSession(token, (init?.method ?? "GET").toUpperCase() !== "GET");
  return res;
};

export const api = new Client(API_BASE, { fetcher: authFetcher });

// The client of the public pages (the haulier's transport-order link): it sends no session, so a
// signed-in user's token never travels with a request a link opened, and the endpoints answer the
// same for everyone (`auth: false` endpoints are plain methods of the generated client).
export const publicApi = new Client(API_BASE);

// The same client, except that its requests outlive the page (fetch keepalive), so a save on its
// way when the tab closes still arrives. Browsers take such a request only with a small body -
// 64 KiB for all of a page's together - and refuse a bigger one outright.
export const keepaliveApi = api.with({ requestInit: { keepalive: true } });
const KEEPALIVE_MAX_BYTES = 60 * 1024;

/** The client for a write of `body`: the keepalive one when the body fits its limit, else the ordinary one. */
export const clientForBody = (body: unknown): Client =>
  // Measured in bytes, as the browser counts: a Czech letter takes two.
  new Blob([JSON.stringify(body)]).size <= KEEPALIVE_MAX_BYTES ? keepaliveApi : api;

// Why a request was refused, in the API's own sentence ("quote QCZ... not found") - or that the
// server could not be reached, when there is none: no connection, or a reply that did not come
// from the API, for which the client reports the code "unknown" and a text not worth showing.
export function apiErrorMessage(err: unknown): string {
  // Not the server's doing: the file chosen can't be read any more, and the message says what to do.
  if (err instanceof FileUnreadableError) return err.message;
  if (!isAPIError(err) || err.code === ErrCode.Unknown || !err.message) return "the server could not be reached";
  return plainDecodeError(err.message) ?? err.message;
}

// Encore refuses a text longer than its MaxLen before the endpoint runs, in its decoder's words:
// "unable to decode request body: companyName: length too long (got 308, expected at most 300) at line 1
// column 325", or "unable to decode query string: search: length too long ...". Shown as a sentence
// instead (CDB#16), naming the field where people know it by a name; every other message stays the server's
// own. Its figures for a text are bytes, not the characters a field counts (a Czech letter takes two), so
// the sentence names none.
const TOO_LONG = /^unable to decode (?:request body|query string)\b(?:[\s\S]*?([\w.[\]]+):)?\s*length too long \(got \d+, expected at most (\d+)\)/i;
const tooLongMessage = (what: string) => `${what} is too long for the server (a letter with a diacritic counts twice). Shorten it and try again.`;
export const TOO_LONG_MESSAGE = tooLongMessage("A text");

const TEXT_FIELDS: Record<string, string> = {
  companyName: "The company name",
  fileName: "The file's name",
  name: "The name",
  search: "The searched text",
};

// The same words refuse a list with too many entries: there the figure is their number.
const LIST_FIELDS: Record<string, string> = { containers: "container lines", shipmentIds: "shipments", fromShipmentIds: "shipments" };

// A request over the endpoint's `bodyLimit` (a large file) is refused in the server's own technical words.
const TOO_LARGE = /\blength limit exceeded\b|\bbody too large\b|\bpayload too large\b/i;
export const TOO_LARGE_MESSAGE = "This is too large for the server: send a smaller file, or split it.";

function plainDecodeError(message: string): string | null {
  if (TOO_LARGE.test(message)) return TOO_LARGE_MESSAGE;
  const tooLong = TOO_LONG.exec(message);
  if (!tooLong) return null;
  const field = tooLong[1]?.split(".").at(-1) ?? "";
  if (Object.hasOwn(LIST_FIELDS, field)) return `Too many ${LIST_FIELDS[field]} at once: at most ${tooLong[2]} are taken.`;
  return Object.hasOwn(TEXT_FIELDS, field) ? tooLongMessage(TEXT_FIELDS[field]!) : TOO_LONG_MESSAGE;
}

// The server's word that what was asked for does not exist: an answer, where any other failure
// says nothing about it.
export function isNotFound(err: unknown): boolean {
  return isAPIError(err) && err.code === ErrCode.NotFound;
}

// Re-export types from the generated client for convenience
export type { default as Client } from "./client";
export * from "./client";

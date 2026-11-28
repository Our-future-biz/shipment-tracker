// The warehouse role (Owl Council 2, M5): a warehouse hand with a floor phone was a plain "user"
// and could read every job's buying and selling. An account with the role "warehouse" works in
// Warehouse Concept only: every other service refuses it, but for the few calls its screens need
// (the names of colleagues, its own table layouts, which warehouse the company works in). One
// guard (lib/warehouseRoleGuard), added to every service but Warehouse Concept - whose own guard
// lets the role in once the company is switched to it - so an endpoint added later is closed to
// the role too. The rule itself is here, pure, so it is tested without the Encore runtime.

export const WAREHOUSE_ROLE = "warehouse";

/** What a warehouse account still reaches outside Warehouse Concept: method and path, exactly. */
export const WAREHOUSE_ROLE_OPEN: readonly { method: string; path: RegExp }[] = [
  // Names and e-mails of the company's users: who stamped, who is the Shipment Owner.
  { method: "GET", path: /^\/auth\/users\/?$/ },
  // Its own saved table layouts.
  { method: "GET", path: /^\/column-templates\/?$/ },
  { method: "POST", path: /^\/column-templates\/?$/ },
  { method: "DELETE", path: /^\/column-templates\/[^/]+\/?$/ },
  // Which warehouse the company works in.
  { method: "GET", path: /^\/warehouse-mode\/?$/ },
  // Its own session, read again whenever the phone reloads the page (Test Council S4-02): the
  // endpoint answers only with the caller's own user and company. Refused, a reload locked the
  // phone on "The server could not be reached" until the token ran out.
  { method: "GET", path: /^\/auth\/me\/?$/ },
];

/**
 * What the app itself may write for a warehouse account (Test Council B2 = S3-01 = S4-01 = X-01): the day or the
 * plate a hand's gate stamp owes its shipment, sent by the gate's outbox as the hand who stamped. Only a call that
 * carries the app's-own-write mark (AuthData.appWrite, which no browser request can set) and only this one
 * endpoint - the hand's own edit of a shipment stays refused.
 */
export const WAREHOUSE_ROLE_APP_WRITES: readonly { method: string; path: RegExp }[] = [{ method: "PATCH", path: /^\/shipments\/[^/]+\/?$/ }];

export const WAREHOUSE_ROLE_REFUSAL = "A warehouse account works in the warehouse only.";

/**
 * Why a call outside Warehouse Concept is refused for this role, or null: only the warehouse role is held, to the
 * few calls above. `appWrite`: the call is the app's own write for the account (never set by a browser request).
 */
export function warehouseRoleRefusal(role: string | null | undefined, method: string | undefined, path: string | undefined, appWrite?: boolean): string | null {
  if (role !== WAREHOUSE_ROLE) return null;
  const m = (method ?? "").toUpperCase();
  const p = path ?? "";
  const hit = (o: { method: string; path: RegExp }) => o.method === m && o.path.test(p);
  if (appWrite === true && WAREHOUSE_ROLE_APP_WRITES.some(hit)) return null;
  return WAREHOUSE_ROLE_OPEN.some(hit) ? null : WAREHOUSE_ROLE_REFUSAL;
}

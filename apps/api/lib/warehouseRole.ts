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
];

export const WAREHOUSE_ROLE_REFUSAL = "A warehouse account works in the warehouse only.";

/** Why a call outside Warehouse Concept is refused for this role, or null: only the warehouse role is held, to the few calls above. */
export function warehouseRoleRefusal(role: string | null | undefined, method: string | undefined, path: string | undefined): string | null {
  if (role !== WAREHOUSE_ROLE) return null;
  const m = (method ?? "").toUpperCase();
  const p = path ?? "";
  return WAREHOUSE_ROLE_OPEN.some((o) => o.method === m && o.path.test(p)) ? null : WAREHOUSE_ROLE_REFUSAL;
}

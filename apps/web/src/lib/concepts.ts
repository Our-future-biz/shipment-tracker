// Who sees the concept modules (menu, pages and the concept parts other screens embed): superadmins
// always; a company's own people once a superadmin switched the company to Warehouse Concept
// (canSeeWarehouseConcept) or to Trucking (its pilot people, hooks/useTruckingAccess). Everyone else
// works with the normal modules. Pure, so it is tested without React.

export interface ConceptUser {
  role: string;
}

/** Whether `user` sees the concept modules without any company switch: a superadmin. */
export const canSeeConcepts = (user: ConceptUser | null | undefined): boolean => user?.role === "superadmin";

/** The roles of a company that work in Warehouse Concept once the company is switched to it (the server's SWITCHED_ROLES). */
export const SWITCHED_ROLES: readonly string[] = ["admin", "manager", "user", "warehouse"];

/**
 * The warehouse hand's account (Owl Council 2, M5): it works in the warehouse only. The server
 * refuses the role everywhere else (api lib/warehouseRole); here it gets the phone's floor mode and
 * nothing of the rest of the app - no menu, no bell, no search.
 */
export const WAREHOUSE_ROLE = "warehouse";
export const isWarehouseHand = (user: ConceptUser | null | undefined): boolean => user?.role === WAREHOUSE_ROLE;
/** Where a warehouse hand lands, and the only pages they open. */
export const WAREHOUSE_HAND_HOME = "/warehouse-concept/floor";
export const warehouseHandPath = (pathname: string): boolean => pathname.replace(/\/$/, "") === WAREHOUSE_HAND_HOME || pathname.startsWith(`${WAREHOUSE_HAND_HOME}/`);

/**
 * Whether `user` sees Warehouse Concept (Owl Council 2, M6): a superadmin always - the prototype,
 * and preparing a company's carry-over - and a company's own people once the company is switched
 * to it and its cut-over day has come. Trucking Concept stays with canSeeConcepts.
 */
export const canSeeWarehouseConcept = (user: ConceptUser | null | undefined, switched: boolean): boolean =>
  canSeeConcepts(user) || (switched && !!user && SWITCHED_ROLES.includes(user.role));

/** The warehouse managers' page: the one page of Warehouse Concept that admins and managers open while their company is not switched to it. */
export const WAREHOUSE_MANAGERS_PATH = "/warehouse-concept/managers";

/** Whether `user` opens that page without seeing the rest of the concept module: an admin or a manager. */
export const isWarehouseManagerOnly = (user: ConceptUser | null | undefined): boolean => user?.role === "admin" || user?.role === "manager";

/**
 * How the warehouse managers' page shows for `user` (Test Council X-03). The "admins and managers get
 * two tabs, no Cockpit, plain text" rule was made for a company that is not switched - nobody but a
 * superadmin worked in the Concept then. It was asked by role alone, so a switched company's own
 * managers lost the Cockpit and the month's Waivers list on the very day their warehouse moved there.
 * `conceptOpen`: the user sees Warehouse Concept (a superadmin, or the company is switched).
 * - `cockpit`: the Cockpit tab with the Waivers list - for who the server lets read it (superadmins,
 *   admins and managers), once the Concept is open to them. A plain user of a switched company got
 *   the tab and then "Could not load the warehouse".
 * - `linked`: what leads into the module is a link, not plain text.
 */
export const warehouseManagersView = (user: ConceptUser | null | undefined, conceptOpen: boolean): { cockpit: boolean; linked: boolean } => ({
  cockpit: conceptOpen && (canSeeConcepts(user) || isWarehouseManagerOnly(user)),
  linked: conceptOpen,
});

/** The path prefixes of the concept modules' own pages. */
export const CONCEPT_PATHS = ["/warehouse-concept", "/trucking"] as const;

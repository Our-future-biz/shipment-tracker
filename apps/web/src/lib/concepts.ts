// Who sees the superadmin-only preview pages of the concept modules: superadmins. Pure, so it is tested without React.

export interface ConceptUser {
  role: string;
}

/** Whether `user` sees the superadmin-only preview pages of the concept modules: a superadmin. */
export const canSeeConcepts = (user: ConceptUser | null | undefined): boolean => user?.role === "superadmin";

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

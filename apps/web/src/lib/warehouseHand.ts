// The warehouse hand's account and where it may go. Pure, so it is tested without React.

export interface HandUser {
  role: string;
}

/**
 * The warehouse hand's account (Owl Council 2, M5): it works in the warehouse only. The server
 * refuses the role everywhere else (api lib/warehouseRole); here it gets the phone's floor mode and
 * nothing of the rest of the app - no menu, no bell, no search.
 */
export const WAREHOUSE_ROLE = "warehouse";
export const isWarehouseHand = (user: HandUser | null | undefined): boolean => user?.role === WAREHOUSE_ROLE;
/** Where a warehouse hand lands, and the only pages they open. */
export const WAREHOUSE_HAND_HOME = "/warehouse/floor";
/** The loading plan of a box in their warehouse, to read only (Council Outlay 19, W7): of the planner, this page and nothing else. */
const BOX_PLAN = /^\/loading-planner\/box\/[^/]+\/?$/;
export const boxPlanHref = (containerId: string): string => `/loading-planner/box/${containerId}`;
export const warehouseHandPath = (pathname: string): boolean => pathname.replace(/\/$/, "") === WAREHOUSE_HAND_HOME || pathname.startsWith(`${WAREHOUSE_HAND_HOME}/`) || BOX_PLAN.test(pathname);

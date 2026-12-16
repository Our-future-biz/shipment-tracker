import { WAREHOUSE_ROLE } from "@/lib/warehouseHand";
import type { SearchKind } from "./searchTypes";

/** The kinds searched only for the office roles (the server refuses the floor account). */
const OFFICE_ONLY_KINDS: readonly SearchKind[] = ["warehouse"];

/**
 * Whether the main search asks for a kind for a user of this role: a kind they may not see is neither
 * asked nor shown. The warehouse group is searched for every office role; a warehouse (floor) account has no search of it.
 */
export const searchKindAllowed = (kind: SearchKind, role: string | undefined): boolean =>
  !OFFICE_ONLY_KINDS.includes(kind) || (!!role && role !== WAREHOUSE_ROLE);

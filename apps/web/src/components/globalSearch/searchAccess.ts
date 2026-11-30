import { WAREHOUSE_ROLE } from "@/lib/concepts";
import type { SearchKind } from "./searchTypes";

/** The kinds searched only for who sees Warehouse Concept (the server refuses anyone else). */
const WAREHOUSE_CONCEPT_KINDS: readonly SearchKind[] = ["warehouseConcept"];

/**
 * Whether the main search asks for a kind for a user of this role: a kind they may not see is neither
 * asked nor shown. `conceptOpen`: the user sees Warehouse Concept - a superadmin, or anybody of a
 * company switched to it (useCanSeeWarehouseConcept). A warehouse account has no search of the Concept.
 */
export const searchKindAllowed = (kind: SearchKind, role: string | undefined, conceptOpen = false): boolean =>
  !WAREHOUSE_CONCEPT_KINDS.includes(kind) || (conceptOpen && !!role && role !== WAREHOUSE_ROLE);

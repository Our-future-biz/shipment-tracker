import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getAuthData } from "~encore/auth";
import { db } from "../db/db";
import { shipmentClaimTable } from "../schemas/shipmentClaim.schema";
import { isUuid } from "../../../lib/uuid";

interface OpenClaimsRequest {
  /** The shipments asked about; ids that are not uuids are left out. */
  shipmentIds: string[] & MaxLen<500>;
}

interface OpenClaimsResponse {
  /** Of those, the shipments with a claim still open - on the cargo (open, notified, with the insurer) or on costs (open). */
  shipmentIds: string[];
}

/** The statuses of a claim that is still running, of either kind. */
const OPEN_STATUSES = ["open", "notified", "with_insurer"] as const;

// Internal API of Warehouse Concept's retention (Review 5, M3): which of these shipments have a claim
// still open. The warehouse erases a driver's name, ID characters and signature 12 months after the WH
// release - not while a claim on the job may still need who took the cargo. READ ONLY. The company is
// the caller's.
export const _internalOpenClaims = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/open-claims" },
  async ({ shipmentIds }: OpenClaimsRequest): Promise<OpenClaimsResponse> => {
    const { companyID } = getAuthData()!;
    const ids = [...new Set(shipmentIds.filter(isUuid))];
    if (!ids.length) return { shipmentIds: [] };
    const c = shipmentClaimTable;
    const rows = await db
      .selectDistinct({ shipmentId: c.shipmentId })
      .from(c)
      .where(and(eq(c.companyId, companyID), isNull(c.deletedAt), inArray(c.status, [...OPEN_STATUSES]), inArray(c.shipmentId, ids)));
    return { shipmentIds: rows.map((r) => r.shipmentId) };
  },
);

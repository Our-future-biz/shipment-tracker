import { api, type Query } from "encore.dev/api";
import { requireRole } from "../../../lib/rbac";
import type { BellPart } from "../interfaces/interfaces";
import { bellService } from "../services/bell.service";

interface BellReadRequest {
  /** The parts to read, comma separated: "shipmentMentions,noticeboard" */
  parts: Query<string>;
}

interface BellReadResponse {
  parts: BellPart[];
}

/**
 * What the bell shows, in one read (Owl Council 4, step 8). Every part is asked of its own endpoint as the
 * signed-in user, so who may see what stays decided there; one that fails leaves the others standing.
 */
export const bellRead = api(
  { expose: true, auth: true, method: "GET", path: "/bell" },
  async ({ parts }: BellReadRequest): Promise<BellReadResponse> => ({ parts: await bellService.read(parts, requireRole()) }),
);

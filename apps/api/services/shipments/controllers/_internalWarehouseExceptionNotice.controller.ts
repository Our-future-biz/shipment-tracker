import { api, APIError } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { commentService } from "../services/comment.service";
import { isWordNotice } from "../lib/trackingChatNotice";

interface WarehouseExceptionNoticeRequest {
  shipmentId: string;
  /** Damaged | Short | Over */
  type: string & MaxLen<20>;
  pieces: number;
  note: string & MaxLen<1000>;
  /** The container it was found in; "" when none. */
  container: string & MaxLen<50>;
  /** The position's warehouse reference (WCZ…). */
  ref: string & MaxLen<100>;
  /** The cargo is on hold at the warehouse until the exception is resolved. */
  held: boolean;
  /** The gate's outbox row: the same key sent again posts nothing more. */
  idempotencyKey: string & MaxLen<100>;
}

const TYPES = ["Damaged", "Short", "Over"];

/**
 * Internal API of Warehouse Concept's shipment outbox (Owl Council 2, W3 / S4): a damage / short /
 * over exception recorded at the warehouse is posted to the shipment's chat as the one who recorded
 * it, tagging its Person in Charge, Holiday Cover and Sales Person (resolved here from the shipment
 * as stored). Delivered at least once: the key makes a second delivery a no-op.
 */
export const _internalWarehouseExceptionNotice = api(
  { expose: false, auth: true, method: "POST", path: "/internal/shipments/:shipmentId/warehouse-exception-notice" },
  async (req: WarehouseExceptionNoticeRequest): Promise<{ posted: boolean }> => {
    const auth = getAuthData()!;
    // Dangerous goods the warehouse found on cargo not declared so (Test Council S5-04), and an export box a manager let
    // out with something missing (S5-14), come the same way; they count no colli.
    const dangerous = isWordNotice(req.type);
    if (!dangerous && !TYPES.includes(req.type)) throw APIError.invalidArgument(`type must be one of: ${TYPES.join(", ")}`);
    if (!dangerous && (!Number.isInteger(req.pieces) || req.pieces < 1)) throw APIError.invalidArgument("pieces must be a whole number of at least 1");
    const posted = await commentService.postWarehouseExceptionNotice(
      req.shipmentId,
      auth.companyID,
      auth.userID,
      { type: req.type, pieces: req.pieces, note: req.note, container: req.container, ref: req.ref, held: req.held },
      req.idempotencyKey,
    );
    return { posted };
  },
);

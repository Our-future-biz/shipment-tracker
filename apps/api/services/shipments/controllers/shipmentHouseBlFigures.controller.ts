import { api } from "encore.dev/api";
import type { MaxLen } from "encore.dev/validate";
import { getAuthData } from "~encore/auth";
import { shipmentService } from "../services/shipment.service";

interface HouseBlFiguresRequest {
  id: string;
  /** The figures as Document Reading writes them (JSON); "" clears them. */
  value: string & MaxLen<2000>;
  /** The figures the caller read: saved differently meanwhile, nothing is written. */
  expected: string & MaxLen<2000>;
}

interface HouseBlFiguresResponse {
  houseBlFigures: string;
}

/**
 * Document Reading puts the House B/L's Colli, kg and m³ on the shipment whose own House B/L it read. Only for
 * who may change the shipment's details (Handled By, Holiday Cover, a manager).
 */
export const shipmentHouseBlFiguresSet = api(
  { expose: true, auth: true, method: "PUT", path: "/shipments/:id/house-bl-figures" },
  async (req: HouseBlFiguresRequest): Promise<HouseBlFiguresResponse> => {
    return { houseBlFigures: await shipmentService.setHouseBlFigures(req.id, getAuthData()!, req.value, req.expected) };
  },
);

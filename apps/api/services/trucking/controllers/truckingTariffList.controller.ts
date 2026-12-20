import { api } from "encore.dev/api";
import { getAuthData } from "~encore/auth";
import { tariffService } from "../services/tariff.service";
import { LIST_WARN_DAYS } from "../lib/truckingBell";
import type { TariffListItem, TariffSide } from "../interfaces/interfaces";

interface TruckingTariffListRequest {
  side?: TariffSide;
  ownerCustomerId?: string;
}

interface TruckingTariffListResponse {
  tariffs: TariffListItem[];
  /**
   * A version that ends within so many days with no version right after it is said ("Ends soon"), as the managers and
   * the bell are told of a list ending (lib/truckingBell LIST_WARN_DAYS)
   */
  endsSoonDays: number;
}

// Every tariff of the company (buy, sell, internal) with its active and next version.
export const truckingTariffList = api(
  { expose: true, auth: true, method: "GET", path: "/trucking/tariffs" },
  async ({ side, ownerCustomerId }: TruckingTariffListRequest): Promise<TruckingTariffListResponse> => {
    return { tariffs: await tariffService.list(getAuthData()!.companyID, { side, ownerCustomerId }), endsSoonDays: LIST_WARN_DAYS };
  },
);

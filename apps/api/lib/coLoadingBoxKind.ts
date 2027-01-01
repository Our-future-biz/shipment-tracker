// Which of a Co-Loading box's costs a charge stands for: its Origin Costs, Ocean Freight or Destination Costs, or an
// extra the box estimate never includes. One rule for the supplier invoices Invoicing sorts (its lib/coLoadingMoney)
// and for a handling agent's charge for a box that Shipments accepts (Council Outlay 19, F1): a charge accepted under
// one cost and invoiced under another would never be matched. Pure.

import { chargeGroup, toChargeCode } from "./chargeCodes";

/**
 * The code of a category, in any letter case: "OCEAN_FREIGHT" and "Inland_Collection" are the codes
 * they spell (the catalogue's own reading matches a code in lower case only). Text that is no code
 * and no label stays as typed.
 */
export function codeOf(category: string): string {
  const code = toChargeCode(category);
  if (chargeGroup(code) !== null) return code;
  const lower = toChargeCode(category.trim().toLowerCase());
  return chargeGroup(lower) !== null ? lower : code;
}

/** Road freight typed on a shipment by hand: the trunk haul to the hub belongs to the box's Origin Costs (K5), so such a line is remarked on. */
export const ROAD_CODES: readonly string[] = ["road_freight", "road_fuel", "road_toll"];

/**
 * What a Co-Loading box estimate never stands for (Test Council S2-02): the extras a Master Job may
 * carry and pass on to its houses - container demurrage, detention and storage, truck waiting, an
 * inspection - and customs work of any kind. A Master Job's line of one of them is no part of the
 * box's costs: it is left out of what is invoiced against the box costs (S2-01, S2-03), and selling
 * that passes it on counts by what it earns over its cost. An explicit list, not BOX_COVERED_CODES:
 * that list is for a shipment's own lines, and a co-loading Master Job's Destination Costs also carry
 * the port-to-hub haulage, the delivery order fee and documents, under codes of their own.
 */
export const BOX_EXTRA_CODES: readonly string[] = [
  "container_demurrage",
  "demurrage",
  "container_detention",
  "container_storage",
  "cfs_storage",
  "storage",
  "bb_terminal_storage",
  "rail_storage",
  "air_storage",
  "truck_waiting",
  "waiting_time",
  "inspection",
  "container_repair",
];

/** Whether a category is an extra the box estimate never stands for: one of BOX_EXTRA_CODES, or customs work. */
export function isBoxExtra(category: string): boolean {
  const code = codeOf(category);
  return BOX_EXTRA_CODES.includes(code) || chargeGroup(code) === "customs";
}

/** The main carriage and its fuel: the box's Ocean Freight, whatever the mode. */
const MAIN_CARRIAGE_CODES: readonly string[] = ["ocean_freight", "fcl_baf", "lcl_fuel", "bb_bunker", "air_freight", "air_fuel", "air_security", "rail_freight", "rail_wagon", "freight"];
/** The work at the port or place of loading, and the carriage to it. */
const AT_ORIGIN_CODES: readonly string[] = ["fcl_thc_origin", "cfs_origin", "thc_origin", "rail_thc_origin", "air_export_handling", "bb_pre_carriage", "rail_pre_carriage", "pickup", "loading_stevedoring"];
/** The work at the port or place of discharge, and the carriage from it; a delivery order is always the discharge end's. */
const AT_DESTINATION_CODES: readonly string[] = [
  "fcl_thc_destination",
  "cfs_destination",
  "thc_destination",
  "rail_thc_destination",
  "air_import_handling",
  "bb_on_carriage",
  "rail_on_carriage",
  "delivery",
  "discharge_stevedoring",
  "fcl_delivery_order",
  "lcl_delivery_order",
];

/**
 * The box cost a buying line of a Co-Loading box stands for (Test Council S2-01, S2-04): its Origin
 * Costs, Ocean Freight or Destination Costs - or "extra", what the box estimate never includes. Road
 * freight is the main carriage of a road service, and of any other the trunk haul between the port
 * and the hub. Everything else - that haulage, the delivery order, documents, terminal handling, a
 * code the catalogue does not know - is the box's local work at our end of the route: an import
 * box's at destination, an export box's at origin. `direction` is "import" or "export" (a blank one
 * counts as import, as the job rates read it), `mode` the service's (sea_lcl, road, ...).
 */
export function boxKindOf(category: string, direction: string, mode = ""): "origin" | "ocean" | "destination" | "extra" {
  if (isBoxExtra(category)) return "extra";
  const code = codeOf(category);
  if (MAIN_CARRIAGE_CODES.includes(code) || (mode === "road" && ROAD_CODES.includes(code))) return "ocean";
  if (AT_ORIGIN_CODES.includes(code)) return "origin";
  if (AT_DESTINATION_CODES.includes(code)) return "destination";
  return (direction || "").trim().toLowerCase() === "export" ? "origin" : "destination";
}

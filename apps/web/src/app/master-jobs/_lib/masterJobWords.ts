// How a master job is named by its mode and filling (mock test council n31), as the server words it (apps/api
// shipments lib/masterJobKind kindShipments, masterJobMode).

/**
 * Shipments of a Load Type in words: "Full Load shipments", "Consolidation shipments" - but "Single Shipments" and
 * "Project Shipments", never "Single Shipment shipments".
 */
export const kindShipments = (name: string): string => (/shipment$/i.test(name.trim()) ? `${name.trim()}s` : `${name.trim()} shipments`);

/**
 * The freight mode a master job goes by: its own, else - while it has none - the one mode its shipments share
 * (the server's `houseFreightMode`), so a master job of air houses with no Freight Mode is not named or served as
 * sea. "" when neither says.
 */
export const masterJobModeOf = (mj: { freightMode?: string | null; houseFreightMode?: string | null }): string =>
  (mj.freightMode ?? "").trim() || (mj.houseFreightMode ?? "").trim();

/**
 * What its rows, tabs and downloads are named by (freightModeFields modeLabel): its mode with its Trade Direction, each
 * its own, else the one its shipments share. A Domestic one is named as its shipments are, by air too - no MAWB and no
 * airports (owner's decision, 30 Dec 2026). Which rows it shows stays by the mode alone.
 */
export const masterJobNamesOf = (mj: Parameters<typeof masterJobModeOf>[0] & { tradeDirection?: string | null; houseTradeDirection?: string | null }): { freightMode: string; tradeDirection: string } => ({
  freightMode: masterJobModeOf(mj),
  tradeDirection: (mj.tradeDirection ?? "").trim() || (mj.houseTradeDirection ?? "").trim(),
});

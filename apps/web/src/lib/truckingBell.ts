// The Trucking lines of the bell: the bold title of a line by its kind.

/**
 * "Rejected · LCZ…", "Not confirmed · LCZ…", "Contract list ends · Alfa 2026". A contract list about to end was
 * titled "Not confirmed" like an order (Test Council S12-07); a kind this screen does not know yet reads by its
 * name only, never as another kind.
 */
export function truckingBellTitle(kind: string, name: string): string {
  if (kind === "REJECTED") return `Rejected · ${name}`;
  if (kind === "NOT_CONFIRMED") return `Not confirmed · ${name}`;
  if (kind === "SELL_LIST_ENDING") return `Contract list ends · ${name}`;
  return name;
}

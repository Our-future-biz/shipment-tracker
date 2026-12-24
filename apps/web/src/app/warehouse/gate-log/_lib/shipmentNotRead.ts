// The WH release reads the record's shipment first (api warehouse services/gateMovement SHIPMENT_NOT_READ). One that
// could not be read stops it: a manager may let the cargo go with a reason, anybody else tries again in a moment.

const NOT_READ = "The shipment could not be read just now";

/** The server's sentence when a WH release was refused because the shipment could not be read; null for any other error. */
export function shipmentNotReadOf(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const { code, message } = err as { code?: unknown; message?: unknown };
  return code === "failed_precondition" && typeof message === "string" && message.startsWith(NOT_READ) ? message : null;
}

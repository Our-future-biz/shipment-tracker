const SUBJECT_SEPARATOR = " // ";

/** "Internal Reference // Customer Reference"; the Internal Reference alone while there is no Customer Reference. */
export function shipmentEmailSubject(shipment: { jobNumber?: string | null; customerReference?: string | null }): string {
  return [shipment.jobNumber, shipment.customerReference]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(SUBJECT_SEPARATOR);
}

import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";

// A shipment on a master job has two releases (Council Outlay 17, D6): the carrier's of the Master B/L, kept on the
// master job, and its own, in its own three dates - which alone opens the warehouse gate, but for a Direct MBL (the carrier's does too). Its card names them apart.

type Field = { key: string; label: string; ro?: boolean };
type OnMasterJob = { masterJobId: string | null };

const HOUSE_LABELS: Readonly<Record<string, string>> = {
  originalsReceivedDate: "House Originals Received",
  telexReleaseReceivedDate: "House Telex Release",
  deliveryOrderDate: "House Delivery Order",
};

/** The Carrier & Bill of Lading rows: on a master job the shipment's own dates named as its own, and the carrier's release above them. */
export function withReleasesApart<F extends Field>(fields: readonly F[], shipment: OnMasterJob): (F | Field)[] {
  if (!shipment.masterJobId) return [...fields];
  return fields.flatMap((f): (F | Field)[] => {
    const own = HOUSE_LABELS[f.key] ? { ...f, label: HOUSE_LABELS[f.key]! } : f;
    return f.key === "originalsReceivedDate" ? [{ key: "carrierRelease", label: "Carrier's Release", ro: true }, own] : [own];
  });
}

/** What the carrier's release does at the warehouse: of a Direct MBL, which has no House B/L, it is the release. Must match the warehouse's B/L line (api warehouse services/releaseLines). */
export const carrierReleaseHint = (houseBolType: string | null | undefined): string =>
  `Recorded on the master job. ${
    (houseBolType ?? "").trim().toUpperCase() === "DIRECT MBL"
      ? "On a Direct MBL it releases this shipment at the warehouse too: there is no House B/L."
      : "It does not release this shipment at the warehouse: its own release does."
  }`;

/** What the carrier released, as its row says it: "Delivery order 12.12.2026 · Telex release 10.12.2026". */
export function carrierReleaseText(release: interfaces.CarrierRelease | null | undefined): string {
  if (!release) return "";
  const parts = [
    ["Delivery order", release.deliveryOrderDate],
    ["Telex release", release.telexReleaseReceivedDate],
    ["Originals", release.originalsReceivedDate],
  ] as const;
  return parts.flatMap(([word, day]) => (day ? [`${word} ${formatDate(day)}`] : [])).join(" · ") || "None recorded on the master job";
}

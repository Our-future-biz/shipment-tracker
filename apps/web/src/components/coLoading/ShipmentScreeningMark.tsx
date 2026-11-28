"use client";

import { Tooltip } from "antd";
import { Pill } from "@/components/Pill";
import { shipmentScreeningMarks } from "@/app/co-loading/_lib/attention";
import { useShipmentsScreening } from "@/hooks/useCoLoadingServices";

/** What the mark says when the screening could not be read: no mark is not "all clear". */
export const SCREENING_NOT_READ = "The parties' sanctions screening could not be read from the Customer Database: a match would not show here.";

// A Co-Loading shipment's sanctions screening in the header of its own page, beside its sailing
// (Test Council S2-Q2): red when its Customer, Shipper or Consignee matched, amber when one is not
// screened - never, or not within the year - and said when it could not be read. Nothing while it is
// read, or when every party is screened and clear. A company is screened on its page in the Customer
// Database; a party typed by hand on the sailing's Screening card. Only shown where Co-Loading is
// for the shipment (ShipmentSailingChip). Not read, a match recorded for a name typed by hand is still
// shown red beside "Screening not read" (Review 2, minor 8).
export function ShipmentScreeningMark({ shipmentId }: { shipmentId: string }) {
  const { byShipment, read, isError } = useShipmentsScreening([shipmentId]);
  const { known, notRead } = shipmentScreeningMarks(isError ? null : byShipment.get(shipmentId), read && !isError);
  if (!known && !notRead) return null;
  return (
    <>
      {known && (
        <Tooltip title={notRead ? `${known.detail}. ${SCREENING_NOT_READ}` : known.detail}>
          <span>
            <Pill tone={known.tone} role="status" aria-label={`Sanctions screening: ${known.detail}`}>
              {known.text}
            </Pill>
          </span>
        </Tooltip>
      )}
      {notRead && (
        <Tooltip title={SCREENING_NOT_READ}>
          <span>
            <Pill tone="amber" role="status" aria-label={SCREENING_NOT_READ}>
              Screening not read
            </Pill>
          </span>
        </Tooltip>
      )}
    </>
  );
}

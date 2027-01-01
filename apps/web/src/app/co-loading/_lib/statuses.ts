// The Shipment Statuses offered for a whole box (Council Outlay 19, K2). Pure, so it is tested without React.

import { getFilteredStatusOptions } from "@/lib/columnConfig";
import { CANCELLED_STATUS } from "@/lib/enums";
import { statusLabel } from "@/lib/shipmentStatus";

/** The statuses of a service's direction (import | export); not Cancelled, which asks its reason on the shipment's page. */
export const boxStatusOptions = (direction: string | null | undefined): { value: string; label: string }[] =>
  getFilteredStatusOptions(direction === "import" ? "Import" : direction === "export" ? "Export" : null)
    .filter((s) => s !== CANCELLED_STATUS)
    .map((value) => ({ value, label: statusLabel(value) }));

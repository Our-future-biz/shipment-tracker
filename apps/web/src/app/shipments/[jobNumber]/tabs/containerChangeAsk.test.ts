import { describe, expect, it } from "vitest";
import type { ShipmentItem } from "@/hooks/useShipments";
import { containerChangeReasons, containerChangeWarning } from "./containerChangeAsk";

const job = (values: Partial<ShipmentItem> = {}) => ({ status: "Arrived [IMP]", freightMode: "Sea Freight", ...values }) as ShipmentItem;

describe("changing the containers of a shipment whose documents may be out (SH31-1748)", () => {
  it("is not asked about on an open one", () => {
    expect(containerChangeReasons(job({ invoicingStatus: "To Invoice" } as Partial<ShipmentItem>), false)).toEqual([]);
    expect(containerChangeWarning([])).toBe("");
  });

  it("says what applies: cancelled, invoiced or an open invoice, the house bill released", () => {
    expect(containerChangeReasons(job({ status: "Cancelled Shipment" }), false)).toEqual(["is cancelled"]);
    expect(containerChangeReasons(job(), true)).toEqual(["has an open invoice"]);
    const released = { houseBolRelease: { releasedAt: "2026-12-28" } } as unknown as Partial<ShipmentItem>;
    const all = containerChangeReasons(job({ status: "Cancelled Shipment", invoicingStatus: "Invoiced", ...released }), true);
    expect(containerChangeWarning(all)).toBe(
      "This shipment is cancelled, is invoiced and has its House BoL released. Documents already issued may no longer match its containers.",
    );
  });
});

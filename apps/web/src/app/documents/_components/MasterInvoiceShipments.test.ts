import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { MasterInvoiceShipments, type MasterInvoiceShipment } from "./MasterInvoiceShipments";

const row = (shipmentId: string, over: Partial<MasterInvoiceShipment> = {}): MasterInvoiceShipment => ({ shipmentId, jobNumber: shipmentId, party: "", cancelled: false, leftBehind: false, tons: 1, cbm: 1, freightTon: 1, ...over });
const part = (shipmentId: string, over: Partial<interfaces.MasterJobInvoicePart>): interfaces.MasterJobInvoicePart => ({ shipmentId, amount: null, billed: false, byTrucking: false, own: [], ...over });
const shown = (over: Partial<Parameters<typeof MasterInvoiceShipments>[0]> = {}) =>
  renderToStaticMarkup(createElement(MasterInvoiceShipments, { rows: [row("CZ1"), row("CZ2", { leftBehind: true })], ticked: new Set(["CZ1"]), onTick: () => {}, onTickAll: () => {}, method: "wm", onMethod: () => {}, byChargeableWeight: false, ...over }));

describe("the shipments a master job's invoice is split over", () => {
  it("mark a Short-shipped one, and count only the ticked", () => {
    const html = shown();
    expect(html).toContain("1 of 2 shipments ticked");
    expect(html).toContain(">Short-shipped<");
    expect(html).not.toContain("gets no part");
  });

  it("say on the master job's own line that it gets no part, and count what it was billed with, unticked too", () => {
    expect(shown({ onMasterJob: [part("CZ1", { amount: "100.00" }), part("CZ2", { leftBehind: true })] })).toContain("Short-shipped: gets no part");
    const billed = shown({ onMasterJob: [part("CZ1", { amount: "100.00" }), part("CZ2", { leftBehind: true, billed: true, amount: "20.00" })] });
    expect(billed).not.toContain("gets no part");
    expect(billed).toContain("Billed: it stays");
    expect(billed).toContain(">120.00<");
  });

  it("say they are being read, not that there are none", () => {
    expect(shown({ rows: [], loading: true })).toContain("Reading the master job");
    expect(shown({ rows: [] })).toContain("This master job has no shipments.");
  });
});

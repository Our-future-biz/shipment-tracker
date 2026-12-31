import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { APIError, ErrCode } from "@/lib/api";

const line = { shipmentId: "s1", jobNumber: "CZROAD00000004", deleted: false, what: ["Pick-Up Date to Trucking"], lastError: "Trucking could not be reached", since: "2026-12-28T10:00:00Z" };
const read = vi.hoisted(() => ({ unsent: [] as unknown[], readFailed: false, readError: null as unknown, readAgain: vi.fn(), sendAgain: { isPending: false, mutateAsync: vi.fn() } }));
vi.mock("@/hooks/useSendAgain", () => ({ useShipmentsUnsent: () => read }));
vi.mock("@/lib/toast", () => ({ useToast: () => ({}) }));

import { ShipmentSendAgain } from "./ShipmentSendAgain";

const html = (props: Parameters<typeof ShipmentSendAgain>[0]) => renderToStaticMarkup(createElement(ShipmentSendAgain, props)).replaceAll("<!-- -->", "");

// system-31 fault 60: a change the other modules never got was shown nowhere.
describe("what a shipment could not pass on", () => {
  it("is said to a manager with Send again, and is nothing when nothing failed", () => {
    expect(html({ shipmentId: "s1", manager: true })).toBe("");
    read.unsent = [line];
    expect(html({ shipmentId: "s1", manager: true })).toMatch(/Not sent<\/span> — Pick-Up Date to Trucking · Trucking could not be reached.*Send again/);
    expect(html({ shipmentId: "s1", manager: false })).toBe("");
  });

  it("names the job on the managers' page, with a link unless the shipment is deleted", () => {
    read.unsent = [line, { ...line, shipmentId: "s2", jobNumber: "CZROAD00000005", deleted: true }];
    const all = html({ manager: true });
    expect(all).toMatch(/href="\/shipments\/s1"[^>]*>CZROAD00000004</);
    expect(all).toContain("CZROAD00000005");
    expect(all).not.toContain('href="/shipments/s2"');
  });

  it("is said to a manager as not read, with Retry, when it could not be read", () => {
    Object.assign(read, { unsent: [], readFailed: true, readError: new APIError(400, { code: ErrCode.InvalidArgument, message: "Pick a company", details: null }) });
    expect(html({ shipmentId: "s1", manager: true })).toMatch(/Could not load the changes that were not sent - Pick a company.*Retry/);
    expect(html({ shipmentId: "s1", manager: false })).toBe("");
  });
});

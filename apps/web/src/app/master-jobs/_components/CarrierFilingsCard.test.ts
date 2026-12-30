import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { CarrierFilingsCard } from "./CarrierFilingsCard";

const FILING: interfaces.MasterJobFiling = { filing: "vgmClosing", name: "VGM", date: "2026-12-31", time: "12:00", workedOut: false, days: 1, due: "urgent", minutesLeft: null, state: "open", why: "", sent: null };

function card(over: Partial<interfaces.MasterJobFilings> = {}, freightMode = "Sea Freight") {
  const client = new QueryClient();
  client.setQueryData<interfaces.MasterJobFilings>(["master-jobs", "filings", "m1"], { filings: [FILING], refusal: "", warehouseVgm: null, ...over });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(CarrierFilingsCard, { masterJob: { id: "m1", freightMode, tradeDirection: "Export" } as MasterJobItem })));
}

describe("Carrier filings on a master job", () => {
  it("shows each with its deadline, and what the warehouse sent", () => {
    const html = card({ warehouseVgm: { sent: 1, of: 2 } });
    expect(html).toContain("31.12.2026 12:00");
    expect(html).toContain("tomorrow");
    expect(html).toContain("Mark as sent");
    expect(html).not.toContain("Take back");
    expect(html).toContain("sent the VGM of 1 of 2 containers");
  });

  it("offers one that was sent only to take back, one to send again both, and to nobody who may not", () => {
    const sent = { id: "f1", byName: "Eva", at: "2026-12-30T09:15:00.000Z", late: false, shipments: 2 };
    const done = card({ filings: [{ ...FILING, state: "sent", sent }] });
    expect(done).toContain("Take back");
    expect(done).not.toContain("Mark as sent");
    const again = card({ filings: [{ ...FILING, state: "again", why: "CZLCL3 came into the box after it was sent", sent }] });
    expect(again).toContain("Mark as sent");
    expect(again).toContain("CZLCL3 came into the box");
    const refused = card({ refusal: "Only the user in Handled By" });
    expect(refused).toMatch(/<button[^>]*disabled/);
    expect(refused).toContain("Only the user in Handled By");
  });

  it("is not there by air or by road, and says when nothing is due", () => {
    expect(card({}, "Air Freight")).toBe("");
    expect(card({}, "Road Freight")).toBe("");
    expect(card({ filings: [] }, "Rail Freight")).toContain("No filing is due");
  });
});

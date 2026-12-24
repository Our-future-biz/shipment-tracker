import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The Customs page's wiring, read from its source (CU30).
describe("the Customs page", () => {
  const view = readFileSync(join(__dirname, "CustomsView.tsx"), "utf8");

  it("does not pass an unknown count of urgent shipments off as a zero (#7)", () => {
    expect(view).toContain("const urgentSoon = urgentCount.data?.pagination.total;");
  });

  it("keeps the opened shipment's tab in the address, and drops it on the way back to the list (#78)", () => {
    expect(view).toContain('searchParams.get("tab")');
    expect(view).toMatch(/replaceSearchParams\("\/customs", \{ tab: tab === "details" \? null : tab \}\)/);
    expect(view).toContain('listParams.delete("tab");');
  });

  it("says that the opened shipment is cancelled (#83) and reads the list again on coming back to the window (#90)", () => {
    expect(view).toContain("<CancelledNotice shipment={openShipment} />");
    expect(view).toMatch(/fresh: true/);
    // With a shipment open only that one is read again, and its own read is what shows.
    expect(view).toContain("enabled: !openId,");
    expect(view).toContain("fetched.shipment ?? listed");
    // The count on the urgent button follows the list.
    const count = view.slice(view.indexOf("const urgentCount = useQuery("), view.indexOf("const urgentSoon"));
    for (const option of ["staleTime: 0,", "refetchOnWindowFocus: true,", "enabled: !openId,"]) expect(count).toContain(option);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

describe("the Customer Database's tabs, filters, search and views (CD30-0019, CD30-0890)", () => {
  // router.replace asks the web server for the page: with the network off the browser's error page replaced the app.
  it.each(["_components/CustomersView.tsx", "[id]/CustomerDetailContent.tsx", "[id]/_tabs/FinanceTab.tsx"])("%s writes its own address without a request", (file) => {
    expect(source(file)).toContain("replaceQuery(pathname, params)");
    expect(source(file)).not.toContain("router.replace(");
  });

  it("holds every tab in the page's own code, so none has to be fetched when it is opened", () => {
    expect(source("[id]/CustomerDetailContent.tsx")).not.toMatch(/\bimport\(|\blazy\(|next\/dynamic/);
  });
});

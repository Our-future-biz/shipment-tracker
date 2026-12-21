import { describe, expect, it } from "vitest";

describe("next.config redirects", () => {
  it("redirects every old warehouse address", async () => {
    const r = await (await import("../next.config")).default.redirects!();
    expect(r).toEqual(
      expect.arrayContaining([
        { source: "/warehouse-concept", destination: "/warehouse", permanent: true },
        { source: "/warehouse-concept/:path*", destination: "/warehouse/:path*", permanent: true },
        { source: "/warehouse/containers", destination: "/warehouse?tab=containers", permanent: false },
        { source: "/warehouse/:old(in|stock|out)", destination: "/warehouse", permanent: true },
        { source: "/warehouse/:old(in|stock|out)/:id", destination: "/warehouse/shipment/:id", permanent: true },
      ]),
    );
  });

  it("lists them in that order, so they match before any page", async () => {
    const r = await (await import("../next.config")).default.redirects!();
    const at = (s: string) => r.findIndex((x) => x.source === s);
    expect(at("/warehouse-concept")).toBeGreaterThanOrEqual(0);
    expect(at("/warehouse-concept")).toBeLessThan(at("/warehouse-concept/:path*"));
    expect(at("/warehouse-concept/:path*")).toBeLessThan(at("/warehouse/:old(in|stock|out)"));
    expect(at("/warehouse/:old(in|stock|out)")).toBeLessThan(at("/warehouse/:old(in|stock|out)/:id"));
  });
});

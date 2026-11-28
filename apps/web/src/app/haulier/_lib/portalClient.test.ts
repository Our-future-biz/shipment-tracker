import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PORTAL_SESSION_KEY } from "./portalSession";

// Test Council X-02: what the haulier portal really puts on the wire. The web client is edited by
// hand, and its Confirm and POD bodies once left out the fields the server refuses to go without.

type Sent = { url: string; body: Record<string, unknown> | null; headers: Headers };

const loadPortal = async () => {
  vi.resetModules();
  return (await import("./portalClient")).portalApi;
};

describe("the portal's requests, as they leave the browser", () => {
  let sent: Sent[];
  beforeEach(() => {
    sent = [];
    vi.stubGlobal("window", {
      location: { pathname: "/haulier/portal/order", replace: vi.fn() },
      sessionStorage: { getItem: (k: string) => (k === PORTAL_SESSION_KEY ? "session-1" : null), setItem: vi.fn(), removeItem: vi.fn() },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        sent.push({ url: String(url), body: init.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init.headers) });
        return new Response(JSON.stringify({ order: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a Confirm carries the plate, the trailer, the driver, his phone and the accepted conditions", async () => {
    const portal = await loadPortal();
    const confirm = { action: "CONFIRM" as const, reason: "", tractorPlate: "1AB2345", trailerPlate: "1AC9876", driverName: "Petr Svoboda", driverPhone: "+420 603 111 222", acceptConditions: true };
    await portal.respond("trip-1", confirm);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toMatch(/\/portal\/orders\/trip-1\/respond$/);
    expect(sent[0]!.body).toEqual(confirm);
    // The session travels as the header only, never in the body
    expect(sent[0]!.headers.get("x-portal-session")).toBe("session-1");
  });

  it("a Reject carries its reason", async () => {
    const portal = await loadPortal();
    await portal.respond("trip-1", { action: "REJECT", reason: "No truck that day" });
    expect(sent[0]!.body).toEqual({ action: "REJECT", reason: "No truck that day" });
  });

  it("a POD carries 'clean / with remarks' and the remarks", async () => {
    const portal = await loadPortal();
    const pod = { fileName: "pod.pdf", fileBase64: "JVBERi0=", receiverName: "Jana", deliveredAt: null, condition: "REMARKS", remarks: "One carton wet" };
    await portal.pod("trip-1", "c-1", pod);
    expect(sent[0]!.url).toMatch(/\/portal\/orders\/trip-1\/stops\/c-1\/pod$/);
    expect(sent[0]!.body).toEqual(pod);
  });

  it("the stamps and Delivered carry what the server reads", async () => {
    const portal = await loadPortal();
    await portal.stamp("trip-1", { kind: "LOADED", at: null });
    await portal.delivered("trip-1", "c-1", { at: "2026-12-01T10:00:00.000Z", receiverName: "Jana" });
    expect(sent[0]!.body).toEqual({ kind: "LOADED", at: null });
    expect(sent[1]!.body).toEqual({ at: "2026-12-01T10:00:00.000Z", receiverName: "Jana" });
  });
});

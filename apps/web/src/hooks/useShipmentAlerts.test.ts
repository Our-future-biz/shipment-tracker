import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { alertReadKey, customerToldWords, markReadOptions, newAlertCount, remeasureSettled, remeasureToTell, shipmentAlerts, type RemeasureInformed } from "./useShipmentAlerts";
import type { AttachmentItem } from "@/hooks/useShipmentAttachments";

vi.mock("@/lib/api", () => ({ api: { shipments: { alertMarkRead: vi.fn(async () => ({ ok: true })) } } }));

describe("markReadOptions", () => {
  const client = () => ({ setQueryData: vi.fn(), invalidateQueries: vi.fn(async () => undefined) });

  it("takes the badge off at once, before the server has answered", () => {
    const qc = client();
    markReadOptions(qc as unknown as QueryClient, "s1").onMutate();
    expect(qc.setQueryData).toHaveBeenCalledWith(alertReadKey("s1"), { readAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });
  });

  it("reads the server's answer back only once the call took - a failed one leaves the badge off, so the tab does not ask again at once", () => {
    const qc = client();
    const options = markReadOptions(qc as unknown as QueryClient, "s1");
    expect(options).not.toHaveProperty("onSettled");
    expect(options).not.toHaveProperty("onError");
    options.onSuccess();
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: alertReadKey("s1") });
  });
});

describe("shipmentAlerts", () => {
  const doc = (id: string, customsStatus: string, customsReviewedAt: string | null) => ({ id, customsStatus, customsReviewedAt }) as unknown as AttachmentItem;

  it("lists what customs declined, newest first", () => {
    const alerts = shipmentAlerts([doc("a", "declined", "2026-11-06T08:00:00Z"), doc("b", "declined", "2026-11-06T09:00:00Z")]);
    expect(alerts.map((d) => d.id)).toEqual(["b", "a"]);
  });

  it("leaves out an approved document, and one not reviewed", () => {
    const alerts = shipmentAlerts([doc("ok", "approved", "2026-11-06T08:00:00Z"), doc("new", "", null), doc("no", "declined", "2026-11-06T07:00:00Z")]);
    expect(alerts.map((d) => d.id)).toEqual(["no"]);
  });
});

// Council finding K3: a remeasurement accepted since, or matched by Cargo Details now, is no new alert.
describe("newAlertCount", () => {
  const informed = (informedAt: string, over: { acceptedAt?: string | null; nowMatches?: boolean } = {}) => ({ informedAt, acceptedAt: null, nowMatches: false, ...over });

  it("counts what came since the Alerts were last opened, a settled remeasurement not", () => {
    const declined = [{ customsReviewedAt: "2026-11-18T08:00:00Z" }];
    const remeasured = [
      informed("2026-11-18T09:00:00Z"),
      informed("2026-11-18T10:00:00Z", { acceptedAt: "2026-11-18T11:00:00Z" }),
      informed("2026-11-18T10:30:00Z", { nowMatches: true }),
      informed("2026-11-17T09:00:00Z"),
    ];
    expect(newAlertCount(declined, remeasured, null)).toBe(3);
    expect(newAlertCount(declined, remeasured, "2026-11-18T08:30:00Z")).toBe(1);
  });

  it("says when one is settled", () => {
    expect(remeasureSettled(informed("x", { acceptedAt: "2026-11-18T11:00:00Z" }))).toBe(true);
    expect(remeasureSettled(informed("x", { nowMatches: true }))).toBe(true);
    expect(remeasureSettled(informed("x"))).toBe(false);
  });
});

// Test Council S4-10: measured again and found within tolerance, the "customer not told" warning stayed.
describe("the remeasurement the customer has to hear of", () => {
  const entry = (id: string, informedAt: string, verdict: RemeasureInformed["verdict"]) => ({ id, informedAt, verdict }) as RemeasureInformed;

  it("is the newest Inform Operations, when its figures differ", () => {
    const list = [entry("old", "2026-11-20T09:00:00Z", "differs"), entry("new", "2026-11-22T09:00:00Z", "differs")];
    expect(remeasureToTell(list)?.id).toBe("new");
    expect(remeasureToTell([...list].reverse())?.id).toBe("new");
  });

  it("is none once a newer remeasurement is within tolerance, and none without any", () => {
    expect(remeasureToTell([entry("old", "2026-11-20T09:00:00Z", "differs"), entry("new", "2026-11-22T09:00:00Z", "matches")])).toBeNull();
    expect(remeasureToTell([entry("only", "2026-11-22T09:00:00Z", "unknown")])).toBeNull();
    // A newest entry that could not be judged does not hide an older difference.
    expect(remeasureToTell([entry("old", "2026-11-20T09:00:00Z", "differs"), entry("new", "2026-11-22T09:00:00Z", "unknown")])?.id).toBe("old");
    expect(remeasureToTell([])).toBeNull();
  });
});

// Review of system-26: every alert not told pointed at Costs Breakdown, which offers the notice for the newest difference only.
describe("whether the customer heard of a remeasurement, on its alert", () => {
  const fmt = (iso: string) => iso.slice(0, 10);
  const entry = (id: string, told: string | null = null, by = "") => ({ id, customerToldAt: told, customerToldBy: by });

  it("points at Costs Breakdown's notice only on the entry Costs Breakdown offers it for", () => {
    expect(customerToldWords(entry("new"), "new", fmt)).toEqual({ text: "Customer not told yet — the notice to copy is on Costs Breakdown", tone: "amber" });
    expect(customerToldWords(entry("old"), "new", fmt)).toEqual({ text: "Customer not told — a later remeasurement replaced this one", tone: "slate" });
    // A newer remeasurement within tolerance: Costs Breakdown offers none.
    expect(customerToldWords(entry("old"), null, fmt).text).toBe("Customer not told — a later remeasurement replaced this one");
  });

  it("says who told the customer and when, offered or not", () => {
    expect(customerToldWords(entry("old", "2026-11-21T10:00:00Z", "Eva"), "new", fmt)).toEqual({ text: "Customer told on 2026-11-21 by Eva", tone: "green" });
    expect(customerToldWords(entry("new", "2026-11-22T10:00:00Z"), "new", fmt).text).toBe("Customer told on 2026-11-22");
  });
});

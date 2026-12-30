import { describe, expect, it } from "vitest";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { newMasterJobForm, newMasterJobRequest } from "./newMasterJob";

// Every field of the master job filled in, so one that must not be copied would show.
const from = new Proxy({}, { get: (_, key) => (key === "pol" ? "Ningbo (CNNGB)" : `old ${String(key)}`) }) as MasterJobItem;

describe("the window of a new master job", () => {
  it("opens empty, handled by whoever makes it, and sends only what is filled in", () => {
    const form = newMasterJobForm(null, "eva@firm.cz");
    expect(newMasterJobRequest(form, null)).toEqual({ personInCharge: "eva@firm.cz" });
    expect(newMasterJobRequest({ ...form, pol: " Ningbo (CNNGB) " }, null)).toEqual({ personInCharge: "eva@firm.cz", pol: "Ningbo (CNNGB)" });
  });

  it("sends Handled By emptied as nobody, so the server does not fill it in", () => {
    expect(newMasterJobRequest(newMasterJobForm(null, ""), null)).toEqual({ personInCharge: "" });
  });

  it("copies the lane, the line, the depots and the equipment, and nothing else", () => {
    const sent = newMasterJobRequest(newMasterJobForm(from, "eva@firm.cz"), from);
    expect(Object.keys(sent).sort()).toEqual(
      ["destination", "equipment", "freightMode", "hub", "loadType", "personInCharge", "pod", "pol", "redeliveryDepot", "releaseDepot", "serviceName", "shippingLine", "tradeDirection"].sort(),
    );
    expect(sent.personInCharge).toBe("eva@firm.cz");
  });
});

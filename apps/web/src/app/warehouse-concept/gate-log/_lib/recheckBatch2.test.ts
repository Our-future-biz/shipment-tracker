import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasAnyStamp } from "./gate";
import { parseStamp } from "./parseStamp";
import { legGateTime } from "./transportLegs";

// Group recheck, 2nd batch (4 Dec 2026).
describe("a leg's gate day is read as stored (gate day 12.04 for 04.12)", () => {
  const m = { visit: "příjem", gateIn: "2026-12-04T09:30:00.000Z", gateOut: null, transportLegs: [] } as never;

  it("falls back to the gate stamp as stored, never as shown", () => {
    expect(legGateTime({ leg: "IN", gateTime: "" }, m)).toBe("2026-12-04T09:30:00.000Z");
    expect(legGateTime({ leg: "IN", gateTime: "2026-12-05T08:00:00.000Z" }, m)).toBe("2026-12-05T08:00:00.000Z");
  });

  it("reads the stored stamp as 4 December", () => {
    expect(parseStamp(legGateTime({ leg: "IN", gateTime: "" }, m))?.format("DD.MM.YYYY")).toBe("04.12.2026");
  });

  it("reads a time already shown as DD.MM.YYYY as that day, not as month first", () => {
    expect(parseStamp("04.12.2026 10:00")?.format("YYYY-MM-DD HH:mm")).toBe("2026-12-04 10:00");
    expect(parseStamp("04.12.2026")?.format("YYYY-MM-DD")).toBe("2026-12-04");
    expect(parseStamp("")).toBeNull();
    expect(parseStamp("not a time")).toBeNull();
  });
});

describe("a position received by phone only has stamps (WC-0848)", () => {
  const none = { gateIn: null, gateOut: null, impRelease: null, expDraft: null, expReceipt: null };
  it("counts received and left, as the server's hasStamp does, so Remove asks the reason", () => {
    expect(hasAnyStamp(none)).toBe(false);
    expect(hasAnyStamp({ ...none, receivedAt: "2026-12-04T09:30:00.000Z" })).toBe(true);
    expect(hasAnyStamp({ ...none, leftAt: "2026-12-04T09:30:00.000Z" })).toBe(true);
  });
});

describe("wiring found by the recheck", () => {
  const read = (p: string) => readFileSync(join(__dirname, "../../..", p), "utf8");

  it("names the job in the pick-up advice copied on the Shipments Warehouse tab (WC-0522, WC-1429)", () => {
    expect(read("shipments/[jobNumber]/tabs/WarehouseTab.tsx")).toMatch(/<PickupSection ownerId=\{shipment\.id\} messageApi=\{messageApi\} reference=\{shipment\.jobNumber \?\? ""\} \/>/);
    expect(read("shipments/[jobNumber]/tabs/warehouse/PickupSection.tsx")).toMatch(/<ConceptPickupSection [^>]*reference=\{reference\}/);
  });

  it("does not clamp the tolerance to 50 before Save refuses it (S26-132)", () => {
    const view = read("warehouse-concept/settings/_components/WarehouseSettingsView.tsx");
    const field = view.slice(view.indexOf('aria-label="Weight and volume tolerance in percent"'), view.indexOf("value={draft.tolerancePct}"));
    expect(field).not.toMatch(/\bmax=/);
    expect(view).toMatch(/Tolerance: a percentage from 0 to \$\{MAX_TOLERANCE_PCT\}/);
  });

  it("groups a value and its currency select, so a click on the select opens it (TC-0232)", () => {
    expect(read("trucking/_components/TruckingField.tsx")).toMatch(/const Wrap = group \? "div" : "label"/);
    const fields: [string, string][] = [
      ["trucking/_components/ConsignmentLoadFields.tsx", "Goods value"],
      ["trucking/consignments/_components/ExceptionDecideModal.tsx", "Amount"],
      ["trucking/consignments/_components/ExceptionCreateModal.tsx", "Amount (if known)"],
      ["trucking/_components/ConsignmentStopFields.tsx", "Time window"],
      ["trucking/hauliers/_components/HaulierView.tsx", "Limit"],
    ];
    for (const [file, label] of fields) {
      expect(read(file)).toContain(`<TruckingField group label="${label}"`);
    }
  });

  it("draws the Costs tab's invoice number as a box that follows a reloaded line (S22-044)", () => {
    const tab = read("shipments/[jobNumber]/tabs/CostsTab.tsx");
    expect(tab).not.toMatch(/defaultValue=\{r\.invoiceNumber\}/);
    expect(tab).toMatch(/<StoredTextInput[^>]*?stored=\{r\.invoiceNumber\}/);
    const box = read("shipments/[jobNumber]/tabs/StoredTextInput.tsx");
    expect(box).toMatch(/if \(ref\.current && !typed\.current\) ref\.current\.value = stored;/);
    expect(box).toMatch(/if \(!typed\.current\) \{\s*e\.currentTarget\.value = latest\.current;\s*return;/);
  });
});

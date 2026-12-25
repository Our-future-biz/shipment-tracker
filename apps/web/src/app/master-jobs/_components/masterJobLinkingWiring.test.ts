import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The faults of the MJ30 test run that sit in how the two linking windows and the shared parts are wired.
const read = (file: string) => readFileSync(join(__dirname, "../../..", file), "utf8");
const tab = read("app/master-jobs/_components/MasterJobShipments.tsx");
const dialog = read("app/shipments/_components/MasterJobDialog.tsx");

describe("the windows that link shipments", () => {
  it("link with one request, a cancelled shipment only once confirmed (faults 103, 85, 114)", () => {
    expect(dialog.match(/linkShipments\.mutateAsync\(/g)).toHaveLength(1);
    expect(tab.match(/await onLink\(/g)).toHaveLength(1);
    for (const source of [tab, dialog]) {
      expect(source).toMatch(/cancelled\.some\(\(s\) => !confirmed\.some\(\(c\) => c\.id === s\.id\)\)\) return setAskCancelled\(cancelled\)/);
      expect(source).toMatch(/refusal\?\.reason === "cancelled"\) return setAskCancelled/);
      // What was confirmed is linked, or it is said why not (retest of 114).
      expect(source).toMatch(/confirmedNotChosen\(confirmed, chosen/);
    }
    // Asked before a new master job is made, and the answer goes with it: none is left behind empty.
    expect(dialog).toMatch(/createMasterJob\.mutateAsync\(\{ fromShipmentIds: chosen, \.\.\.confirmation \}\)/);
  });

  it("nothing lies over a column's title: the '+' stands above the table, the '⋯' column scrolls along (N13)", () => {
    expect(tab.indexOf('aria-label="Link shipments"')).toBeLessThan(tab.indexOf('<div className="overflow-x-auto">'));
    expect(tab).not.toMatch(/sticky right-0/);
  });

  it("the master job's window asks the server for those not on it (fault 81)", () => {
    expect(tab).toMatch(/useShipmentPicker\(search, \{[^}]*notOnMasterJob: masterJob\.id/);
    expect(read("hooks/useShipmentPicker.ts")).toMatch(/shipmentList\(\{[^}]*notOnMasterJob,/);
  });

  it("stay open beside a click and while the link is under way (faults 84, 96, 107, 108)", () => {
    for (const source of [tab, dialog]) {
      expect(source).toMatch(/maskClosable=\{false\}/);
      expect(source).toMatch(/onClick=\{handleClose\} disabled=\{(linking|isLinking)\}/);
    }
    expect(tab).toMatch(/cancelDisabled=\{unlinking\}/);
  });
});

describe("what a screen reader is told (fault 234)", () => {
  it("a confirmation has its question for a name", () => {
    expect(read("components/ConfirmModal.tsx")).toMatch(/title=\{\s*<span[\s\S]+\{title\}<\/span>\s*<\/span>\s*\}\s*classNames/);
  });
});

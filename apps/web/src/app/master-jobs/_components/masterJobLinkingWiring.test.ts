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

  it("say on which master job each shipment is shown, and ask about a Short-shipped one (MJ31 faults 37, 40)", () => {
    expect(tab).toMatch(/expected: chosen\.map\(\(s\) => \(\{ shipmentId: s\.id, masterJobId: s\.masterJobId \}\)\)/);
    for (const [source, link] of [[tab, "handleLink"], [dialog, "handleConfirm"]] as const) {
      expect(source).toMatch(/refusal\?\.reason === "short_shipped"\) return setAskShortShipped\(\{ shipments: refusal\.shipments, cancelled: confirmed \}\)/);
      expect(source).toMatch(/shortShipped\.length > 0 \? \{ confirmShortShipped: true \}/);
      // The yes said to a cancelled one before goes with it.
      expect(source).toContain(`void ${link}(askShortShipped?.cancelled, askShortShipped?.shipments)`);
    }
  });

  it("the master job's window drops a ticked shipment that no longer belongs on it (MJ31 fault 39)", () => {
    expect(tab).toMatch(/const gone = refusedHere\(e\);\s*setTicked\(\(prev\) => prev\.filter\(\(t\) => !gone\.includes\(t\.id\)\)\);/);
    expect(tab).toMatch(/"does_not_fit" && gone\.length === 0\) \{\s*for \(const id of chosenIds\) void readShipment\(id\)/);
  });

  it("the lock says which of the two does not fit (MJ31 fault 38)", () => {
    expect(tab).toContain('modeFits(s) ? "Another Load Type" : "Another Freight Mode"');
  });

  it("nothing lies over a column's title: the '+' stands above the table, the '⋯' column scrolls along (N13)", () => {
    expect(tab.indexOf('aria-label="Link shipments"')).toBeLessThan(tab.indexOf('<div className="overflow-x-auto '));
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

describe("the Linked Shipments table (MJ31 faults 36, 91)", () => {
  it("cuts no value without showing it whole on hover, its totals too", () => {
    // Every cell that cuts its value short has the value for its title.
    const cut = tab.split("\n").filter((line) => /<td className=\{(CELL|`\$\{CELL\})/.test(line));
    expect(cut.length).toBeGreaterThan(8);
    for (const line of cut) expect(line).toMatch(/title=\{/);
    expect(tab).toMatch(/\$\{TD_TOTAL\} truncate text-right/);
  });
  it("prints whole: on the page's width, its values wrapped, without the \"+\" and the \"⋯\"", () => {
    expect(tab).toContain("border-spacing-0 print:!min-w-0");
    expect(tab).toContain('const ON_PAPER = "print:whitespace-normal print:break-words');
    // The "⋯" cell of the head, the rows and each line under them.
    expect(tab.match(/print:hidden/g)).toHaveLength(6);
  });
});

describe("what a screen reader is told (fault 234)", () => {
  it("a confirmation has its question for a name", () => {
    expect(read("components/ConfirmModal.tsx")).toMatch(/title=\{\s*<span[\s\S]+\{title\}<\/span>\s*<\/span>\s*\}\s*classNames/);
  });
});

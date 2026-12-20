import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const view = readFileSync(join(__dirname, "ConsignmentView.tsx"), "utf8");
const hook = readFileSync(join(__dirname, "../../../../hooks/useTruckingControl.ts"), "utf8");

describe("the exception's Confirm dialog wiring", () => {
  // A second click sent a second confirm: the server refused it ("Nothing waits for a second manager") and the page
  // said "Could not confirm" right after "Decision confirmed".
  it("is busy while the confirmation is on its way", () => {
    expect(hook).toMatch(/isConfirmingException: confirmException\.isPending/);
    const dialog = view.slice(view.indexOf('dialog.action === "confirm"'), view.indexOf('dialog.action === "extra"'));
    expect(dialog).toContain("<ConfirmModal");
    expect(dialog).toMatch(/loading=\{isConfirmingException\}/);
  });
});

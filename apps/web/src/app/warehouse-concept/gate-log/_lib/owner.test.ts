import { describe, expect, it } from "vitest";
import { mayResolveHold, NOTIFY_OPS_HINT, ownerChangeNeedsManager, ownerManagerHint, resolveHoldHint, shipmentOwnerHint, shipmentOwnerOf } from "./owner";

describe("shipment owner", () => {
  it("reads the old walk-in placeholder as nobody and keeps anything else", () => {
    expect(shipmentOwnerOf(NOTIFY_OPS_HINT)).toBe("");
    expect(shipmentOwnerOf("lukas.novak@example.cz")).toBe("lukas.novak@example.cz");
    expect(shipmentOwnerOf("Lukáš")).toBe("Lukáš");
    expect(shipmentOwnerOf(null)).toBe("");
  });

  // Test Council S3-02: anyone at the gate could pick himself as owner and lift a hold.
  it("is a manager's to change on a record linked to a shipment, and on any record with an open hold", () => {
    expect(ownerChangeNeedsManager({ shipmentId: "s1", exceptions: [] })).toBe(true);
    expect(ownerChangeNeedsManager({ shipmentId: null, exceptions: [{ status: "open" }] })).toBe(true);
    expect(ownerChangeNeedsManager({ shipmentId: null, exceptions: [{ status: "resolved" }] })).toBe(false);
    expect(ownerChangeNeedsManager({ shipmentId: null })).toBe(false);
    expect(ownerManagerHint({ shipmentId: "s1" })).toMatch(/Person in Charge/);
    expect(ownerManagerHint({ shipmentId: null })).toMatch(/exception hold is open/);
  });

  it("hints that ops name the owner of an unlinked record", () => {
    expect(shipmentOwnerHint({ warehouseTaskId: null })).toBe(NOTIFY_OPS_HINT);
    expect(shipmentOwnerHint({ warehouseTaskId: "t1" })).toBe("—");
  });

  // The server's holdResolveRefusal (api releaseLines.ts): "Resolve…" was offered to everyone, and refused.
  it("lets a manager or the Shipment Owner (by e-mail, any case) resolve an exception hold", () => {
    const owner = "Eva.Novak@example.cz";
    expect(mayResolveHold({ isManager: true, userEmail: "x@example.cz", shipmentOwner: "" })).toBe(true);
    expect(mayResolveHold({ isManager: false, userEmail: " eva.novak@EXAMPLE.cz ", shipmentOwner: owner })).toBe(true);
    expect(mayResolveHold({ isManager: false, userEmail: "petr@example.cz", shipmentOwner: owner })).toBe(false);
    expect(mayResolveHold({ isManager: false, userEmail: "", shipmentOwner: "" })).toBe(false);
    expect(mayResolveHold({ isManager: false, userEmail: NOTIFY_OPS_HINT, shipmentOwner: NOTIFY_OPS_HINT })).toBe(false);
    expect(resolveHoldHint("Eva Novák")).toBe("Resolved by the Shipment Owner (Eva Novák) or a manager");
    expect(resolveHoldHint("")).toMatch(/no Shipment Owner yet/);
  });
});

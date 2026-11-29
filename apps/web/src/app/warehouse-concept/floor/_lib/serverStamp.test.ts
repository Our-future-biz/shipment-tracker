import { describe, expect, it } from "vitest";
import { warehouseHandPath } from "@/lib/concepts";
import { serverStampOffer, serverStampWaits } from "./serverStamp";

describe("where floor mode offers a container's close and gate-out", () => {
  it("a warehouse hand stamps them on the phone: the container page is not theirs to open", () => {
    expect(serverStampOffer("c1", true)).toEqual({ here: true });
    const office = serverStampOffer("c1", false);
    expect(office).toEqual({ here: false, href: "/warehouse-concept/containers/c1" });
    // The link the hand used to get took them back to the floor (AppShell sends a hand to floor mode).
    expect(warehouseHandPath(office.here ? "" : office.href)).toBe(false);
    expect(warehouseHandPath("/warehouse-concept/floor/container/c1")).toBe(true);
  });

  it("says what it waits for while the box's own writes are still on the phone", () => {
    expect(serverStampWaits(1)).toBe("1 write of this container still waits on the phone — they are sent first.");
    expect(serverStampWaits(3)).toBe("3 writes of this container still wait on the phone — they are sent first.");
  });
});

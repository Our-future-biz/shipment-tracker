import { describe, expect, it } from "vitest";
import { vgmBoxLine, vgmSentWords } from "./masterJobVgm";

// "VGM sent" on the sailing's Master Job card (Test Council S5-Q4 (b)), as its Master Job read carries it.

const when = () => "26.11.2026 14:05";
const sent = { kg: 4442, by: "Eva", at: "2026-11-26T13:05:00Z" };

describe("the VGM of a box made from the sailing's Master Job", () => {
  it("says the weight, who and when - or that it is not sent yet", () => {
    expect(vgmSentWords({ vgmSent: sent }, when)).toBe("VGM sent 4,442 kg by Eva · 26.11.2026 14:05");
    expect(vgmSentWords({ vgmSent: { ...sent, by: "" } }, when)).toBe("VGM sent 4,442 kg · 26.11.2026 14:05");
    expect(vgmSentWords({ vgmSent: null }, when)).toBe("VGM not sent yet");
  });

  it("says a box that weighs another figure since it was sent is to be sent again, amber until it is", () => {
    expect(vgmBoxLine({ vgmSent: sent, sentDiffers: false }, when)).toEqual({ text: "VGM sent 4,442 kg by Eva · 26.11.2026 14:05", tone: "green" });
    expect(vgmBoxLine({ vgmSent: sent, sentDiffers: true }, when)).toEqual({
      text: "VGM sent 4,442 kg by Eva · 26.11.2026 14:05 — the box now weighs another figure: send the VGM again",
      tone: "amber",
    });
    expect(vgmBoxLine({ vgmSent: null, sentDiffers: false }, when)).toEqual({ text: "VGM not sent yet", tone: "amber" });
  });
});

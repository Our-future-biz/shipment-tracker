import type { interfaces } from "@/lib/api/client";

// "VGM sent" on the sailing's Master Job card (Test Council S5-Q4, answer (b)): the export boxes the
// warehouse made from the Master Job, with the VGM as it was sent there, carried on the sailing's
// Master Job read. Read only; nothing is sent from Co-Loading.

export type WarehouseVgmBox = interfaces.WarehouseVgmBox;

/** "VGM sent 4,442 kg by Eva · 26.11.2026 14:05", or "VGM not sent yet". */
export function vgmSentWords(box: Pick<WarehouseVgmBox, "vgmSent">, when: (iso: string) => string): string {
  const v = box.vgmSent;
  if (!v) return "VGM not sent yet";
  return `VGM sent ${v.kg.toLocaleString("en-US", { maximumFractionDigits: 1 })} kg${v.by ? ` by ${v.by}` : ""} · ${when(v.at)}`;
}

/**
 * A box's VGM line on the card: as it was sent - and, when the box weighs another figure since (`sentDiffers`), that it
 * is to be sent again. Green only once sent as the box weighs now; amber while not sent, or sent with another figure.
 */
export function vgmBoxLine(box: Pick<WarehouseVgmBox, "vgmSent" | "sentDiffers">, when: (iso: string) => string): { text: string; tone: "green" | "amber" } {
  const differs = !!box.vgmSent && box.sentDiffers;
  return { text: `${vgmSentWords(box, when)}${differs ? " — the box now weighs another figure: send the VGM again" : ""}`, tone: box.vgmSent && !differs ? "green" : "amber" };
}

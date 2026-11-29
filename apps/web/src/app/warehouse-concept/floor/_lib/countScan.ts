import { ScanBurst, type ScanKey } from "@/app/warehouse-concept/_lib/scanner";

// Handheld scans on the stock count's screen (Owl Council 2, W13). The screen has a scan box of its
// own ([data-scan-box]), so the Warehouse-wide listener stays out: there a scan opened the position
// and the label was never counted. A scan typed into a field (the label box, the place box) is that
// field's. A scan while no field has the focus (after a tap on a button) is caught here: it never
// "clicks" the focused button, and it is read as the next label - unless a label read before still
// waits for its place, which is said instead of replacing it (it would never be counted).

/** A key press as the screen's listener sees it. */
export type CountScanKey = ScanKey & { preventDefault(): void; stopPropagation(): void };

export interface CountScanContext {
  /** Keys typed now go into a field. */
  editable: boolean;
  /** A dialog (the camera) is open. */
  dialog: boolean;
  /** The label read before that still waits for its place, or null. */
  pending: string | null;
}

export type CountScanAction =
  /** Not a scan of this screen's: the key goes on as usual. */
  | { kind: "none" }
  /** A label scanned: read it. */
  | { kind: "read"; value: string }
  /** Scanned while `pending` waits for its place: not read. */
  | { kind: "held"; value: string; pending: string };

/** Feeds one key press to the screen's burst and says what the screen does with it. */
export function countScanStep(burst: ScanBurst, e: CountScanKey, ctx: CountScanContext): CountScanAction {
  if (ctx.editable || ctx.dialog) {
    burst.reset();
    return { kind: "none" };
  }
  const step = burst.feed(e);
  if (step.kind === "pass") return { kind: "none" };
  // From the third fast key on the burst is a scan: its keys and its Enter are kept from the page.
  e.preventDefault();
  e.stopPropagation();
  if (step.kind === "claim") return { kind: "none" };
  return ctx.pending ? { kind: "held", value: step.value, pending: ctx.pending } : { kind: "read", value: step.value };
}

/** What a scan caught while a label waits for its place says. */
export const heldScanWords = (a: { value: string; pending: string }): string => `Say where ${a.pending} is first — ${a.value} was not counted. Scan it again after.`;

/** Nothing on the page has the focus (it fell back to the page itself). */
export const nothingFocused = (active: unknown, body: unknown): boolean => !active || active === body;

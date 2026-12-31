import type { AgentCharge, AgentPackage, CargoDimensionLine, ChangedCargo } from "../interfaces/interfaces";
import { boxFigures } from "./boxUtilization";
import { cargoTotalsOf, packageLines } from "./coLoadingBooking";
import { stageHasLeft } from "./coLoadingSailing";

// A handling agent asks to change, or to cancel, a booking we accepted already (Council Outlay 18, K2; owner's answers, 31 Dec
// 2026): we accept or refuse. Accepted, new figures go into Cargo Details and new amounts onto the job's selling lines; a
// cancelled one leaves its box and is a Cancelled shipment. Not once the box has left, nor over an invoice. Pure.

export const CHANGE_NOTE_MAX = 300;
export type ChangeKind = "change" | "cancel";
export const isChangeKind = (v: unknown): v is ChangeKind => v === "change" || v === "cancel";
export type ChangeSource = "booking" | "cargo";
export const isChangeSource = (v: unknown): v is ChangeSource => v === "booking" || v === "cargo";

export function changeNoteProblem(kind: ChangeKind, note: string): string | null {
  const text = note.trim();
  if (kind === "cancel" && !text) return "Say why the booking is cancelled.";
  return text.length > CHANGE_NOTE_MAX ? `Keep the note to ${CHANGE_NOTE_MAX} characters.` : null;
}

/** Why a booking cannot be changed or cancelled any more, or null. `sailing`: the box its shipment is in, null for none. */
export function changeRefusal(shipment: { cancelled: boolean }, sailing: { stage: string; loadState: string } | null): string | null {
  if (shipment.cancelled) return "This shipment is cancelled.";
  // One left behind did not go with its box.
  return sailing && stageHasLeft(sailing.stage) && sailing.loadState !== "short_shipped" ? "The box of this shipment has left: nothing can be changed or cancelled any more." : null;
}

const chargeKey = (c: AgentCharge) => JSON.stringify([c.type, c.what, c.amount, c.currency]);
export const chargesChanged = (was: readonly AgentCharge[], asked: readonly AgentCharge[]): boolean => was.map(chargeKey).sort().join() !== asked.map(chargeKey).sort().join();
const packageKey = (p: AgentPackage) => JSON.stringify([p.pieces, p.packageType, p.lengthCm, p.widthCm, p.heightCm, p.notStackable]);
export const packagesChanged = (was: readonly AgentPackage[], asked: readonly AgentPackage[]): boolean => was.map(packageKey).join() !== asked.map(packageKey).join();
export const figuresChanged = (was: ChangedCargo, asked: ChangedCargo): boolean => was.colli !== asked.colli || was.weightKg !== asked.weightKg || was.volumeCbm !== asked.volumeCbm;
export const cargoChanged = (was: ChangedCargo, asked: ChangedCargo): boolean => figuresChanged(was, asked) || packagesChanged(was.packages, asked.packages) || chargesChanged(was.charges, asked.charges);

/** "12 colli (was 10), 1,300 kg (was 1,200), other amounts": for the record, which everybody reads - no money. */
export function changeWords(was: ChangedCargo, asked: ChangedCargo): string {
  const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 3 });
  const part = (now: number, before: number, unit: string) => (now === before ? "" : `${n(now)} ${unit} (was ${n(before)})`);
  return [
    part(asked.colli, was.colli, "colli"),
    part(asked.weightKg, was.weightKg, "kg"),
    part(asked.volumeCbm, was.volumeCbm, "cbm"),
    packagesChanged(was.packages, asked.packages) && "other package sizes",
    chargesChanged(was.charges, asked.charges) && "other amounts",
  ]
    .filter(Boolean)
    .join(", ");
}

type Own = Omit<Parameters<typeof boxFigures>[0], "cargoDimensions"> & { cargoDimensions: (Omit<CargoDimensionLine, "volumePerPcM3"> & { volumePerPcM3?: string | null })[] };
type Line = Own["cargoDimensions"][number];
const num = (v: string | null | undefined) => Number((v ?? "").replace(/[\s,]/g, "")) || 0;
const says = (l: Line) => [l.lengthCm, l.widthCm, l.heightCm, l.weightPerPcKg, l.volumePerPcM3].some((v) => num(v) > 0);
const lineKey = (l: Line) => JSON.stringify([num(l.pieces), num(l.lengthCm), num(l.widthCm), num(l.heightCm), num(l.weightPerPcKg), num(l.volumePerPcM3), l.packageType.trim(), l.stackable.trim()]);
const adrKey = (l: Line) => JSON.stringify([l.adrUn ?? "", l.adrClass ?? "", l.adrPackingGroup ?? ""]);

export type CargoWrite = { how: "none" } | { how: "by_hand" } | { how: "write"; data: { pcs: string; totalWeightTons: string; totalVolumeCbm: string; cargoDimensions?: CargoDimensionLine[] } };

/**
 * What accepting writes into Cargo Details. "none": the shipment says the new figures already, or none of them is changed.
 * "by_hand": our people gave its lines sizes or weights of their own since it was booked - which line changes is theirs to say:
 * they enter it, and it is then accepted as "none".
 */
export function cargoWrite(own: Own, was: ChangedCargo, asked: ChangedCargo): CargoWrite {
  const packages = packagesChanged(was.packages, asked.packages);
  const now = boxFigures({ ...own, cargoDimensions: own.cargoDimensions.map((l) => ({ ...l, volumePerPcM3: l.volumePerPcM3 ?? null })) });
  const same = now.colli === asked.colli && Math.abs(now.weightKg - asked.weightKg) < 0.05 && Math.abs(now.volumeCbm - asked.volumeCbm) < 0.0005;
  if (!packages && (same || !figuresChanged(was, asked))) return { how: "none" };
  const lines = own.cargoDimensions;
  const asBooked = was.packages.length > 0 && lines.map(lineKey).join() === packageLines(was.packages).map(lineKey).join();
  const plain = lines.length === 0 || (lines.length === 1 && !says(lines[0]!));
  if ((!asBooked && !plain) || new Set(lines.map(adrKey)).size > 1) return same ? { how: "none" } : { how: "by_hand" };
  const [first] = lines;
  const kept = first ? { containerId: first.containerId ?? null, adrUn: first.adrUn, adrClass: first.adrClass, adrPackingGroup: first.adrPackingGroup } : {};
  const next =
    asked.packages.length > 0
      ? packageLines(asked.packages).map((l) => ({ ...l, ...kept }))
      : first && plain
        ? [{ ...first, volumePerPcM3: first.volumePerPcM3 ?? "", pieces: String(asked.colli) }]
        : first
          ? [{ ...packageLines([{ pieces: asked.colli, packageType: "", lengthCm: null, widthCm: null, heightCm: null, notStackable: false }])[0]!, ...kept }]
          : undefined;
  return { how: "write", data: { ...cargoTotalsOf(asked), ...(next ? { cargoDimensions: next } : {}) } };
}

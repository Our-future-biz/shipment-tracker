import { gaugeMeasures, type OogCheck } from "@/lib/oogGauge";
import { gaugeCheckOf, isOog } from "./loadStats";
import type { ContainerLoad } from "./plan";

// The out-of-gauge request of one container (Council Outlay 14, P10): what a carrier's form asks -
// how far the cargo stands out on each side, above and over each end, its weight and where its
// centre of gravity lies - as figures, and as text to copy into the form. Measured on the cargo as
// the plan stows it, against the in-gauge measures of the app's one out-of-gauge table. Indicative:
// the carrier's own equipment and its stowage planner decide.

export interface OogRequest {
  /** The container's place in the plan, from 1, and its type. */
  number: number;
  type: string;
  flatRack: boolean;
  colli: number;
  /** What the cargo is, each name once. */
  cargo: string[];
  /** The cargo as a whole, in cm: its length along the container, its width, its highest point above the floor. */
  overall: { length: number; width: number; height: number };
  /** What it is measured against, in cm. */
  inGauge: { length: number; width: number; height: number };
  /**
   * What stands out, in whole cm; 0 where nothing does. Left and right across the floor; front is
   * the front wall (a flat rack's left end wall), back the door end. As in the table's verdict, a
   * flat rack's measure within the liner's limit stands out by 0: it is listed under `liner`.
   */
  overWidth: { left: number; right: number };
  overHeight: number;
  overLength: { front: number; back: number };
  /** A flat rack's measures past the in-gauge figure but within the liner's limit: in gauge only once the liner confirms them. */
  liner: OogCheck["liner"];
  weightKg: number;
  /** With the empty container's weight: an estimate. */
  grossKg: number;
  /** The centre of gravity in cm: from the front wall (left end wall), from the left side, above the floor. */
  gravity: { fromFront: number; fromLeft: number; height: number };
  /** Slots lost around the container, counted as 20' slots; the table's figure, with the cargo taken as centred. */
  lostSlots: number;
}

const cm = (mm: number) => Math.round(mm / 10);

/**
 * How far cargo reaching `before` and `after` mm from the middle stands out of a measure of `gaugeCm`
 * on each side, in whole cm. Cargo in the middle stands out alike on both sides, by the figure of the
 * table's verdict (checkOog): the plan centres to the millimetre, so 2 mm of difference are none.
 * Other cargo is measured on each side by itself, a part of a cm counted whole.
 */
function overSides(before: number, after: number, gaugeCm: number): [number, number] {
  if (Math.abs(before - after) <= 2) {
    const each = Math.max(0, Math.round((Math.ceil((before + after) / 10) - gaugeCm) / 2));
    return [each, each];
  }
  const over = (mm: number) => Math.max(0, Math.ceil(mm / 10 - gaugeCm / 2));
  return [over(before), over(after)];
}

/**
 * The request of a load, or null: for a standard container, an empty one, a type the table does not
 * hold (the hard-tops) and cargo the table calls in gauge - there is nothing to request then.
 */
export function oogRequestOf(load: ContainerLoad, number: number): OogRequest | null {
  const { container, pieces } = load;
  const gauge = gaugeMeasures(container.name);
  const check = gaugeCheckOf(load);
  if (!gauge || !check || !isOog(check) || pieces.length === 0) return null;
  const minX = Math.min(...pieces.map((p) => p.x));
  const maxX = Math.max(...pieces.map((p) => p.x + p.width));
  const minZ = Math.min(...pieces.map((p) => p.z));
  const maxZ = Math.max(...pieces.map((p) => p.z + p.length));
  const top = Math.max(...pieces.map((p) => p.y + p.height));
  const midX = container.internalW / 2;
  const midZ = container.internalL / 2;
  const weight = pieces.reduce((sum, p) => sum + p.weightKg, 0);
  const at = (pick: (p: (typeof pieces)[number]) => number) => (weight > 0 ? pieces.reduce((sum, p) => sum + p.weightKg * pick(p), 0) / weight : 0);
  // An open top has walls: nothing stands out sideways or over an end, only above. A measure the
  // verdict does not count as out (within the liner's limit) stands out by nothing here either.
  const sides = gauge.flatRack;
  const out = { width: sides && check.overWidthPerSide > 0, height: check.overHeight > 0, length: sides && check.overLengthPerEnd > 0 };
  const [left, right] = out.width ? overSides(midX - minX, maxX - midX, gauge.width) : [0, 0];
  const [front, back] = out.length ? overSides(midZ - minZ, maxZ - midZ, gauge.length) : [0, 0];
  return {
    number,
    type: container.name,
    flatRack: gauge.flatRack,
    colli: pieces.length,
    cargo: [...new Set(pieces.map((p) => p.name || "Cargo"))],
    overall: { length: Math.ceil((maxZ - minZ) / 10), width: Math.ceil((maxX - minX) / 10), height: Math.ceil(top / 10) },
    inGauge: { length: gauge.length, width: gauge.width, height: gauge.height },
    overWidth: { left, right },
    overHeight: out.height ? check.overHeight : 0,
    overLength: { front, back },
    liner: check.liner,
    weightKg: Math.round(weight),
    grossKg: Math.round(weight + container.tareKg),
    gravity: { fromFront: cm(at((p) => p.z + p.length / 2)), fromLeft: cm(at((p) => p.x + p.width / 2)), height: cm(at((p) => p.y + p.height / 2)) },
    lostSlots: check.lost.total,
  };
}

const n = (value: number) => value.toLocaleString("en-US");

/** "height 222 cm (in gauge up to 218 cm, liner's limit 223 cm)": the measures a flat rack takes only once the liner confirms them. */
export const linerText = (liner: OogCheck["liner"]): string =>
  liner.map((l) => `${l.measure} ${n(l.value)} cm (in gauge up to ${n(l.inGauge)} cm, liner's limit ${n(l.limit)} cm)`).join(", ");

/** The request as text for a carrier's form or an e-mail: one fact a line, in cm and kg. */
export function oogRequestText(request: OogRequest, planName: string): string {
  const front = request.flatRack ? "left end" : "front wall";
  const back = request.flatRack ? "right end" : "door end";
  const lines = [
    "OUT-OF-GAUGE REQUEST",
    planName.trim() ? `Plan: ${planName.trim()}` : "",
    `Container: ${request.type} (no. ${request.number} of the plan)`,
    `Cargo: ${n(request.colli)} colli - ${request.cargo.join(", ")}`,
    `Cargo overall (L x W x H): ${n(request.overall.length)} x ${n(request.overall.width)} x ${n(request.overall.height)} cm`,
    `In gauge up to (L x W x H): ${n(request.inGauge.length)} x ${n(request.inGauge.width)} x ${n(request.inGauge.height)} cm`,
    `Over-width: left ${n(request.overWidth.left)} cm, right ${n(request.overWidth.right)} cm`,
    `Over-height: ${n(request.overHeight)} cm`,
    `Over-length: ${front} ${n(request.overLength.front)} cm, ${back} ${n(request.overLength.back)} cm`,
    request.liner.length > 0 ? `Within the liner's limit, to be confirmed by the liner: ${linerText(request.liner)}` : "",
    `Cargo weight: ${n(request.weightKg)} kg (with the container, estimated: ${n(request.grossKg)} kg)`,
    `Centre of gravity: ${n(request.gravity.fromFront)} cm from the ${front}, ${n(request.gravity.fromLeft)} cm from the left side, about ${n(request.gravity.height)} cm above the floor`,
    request.lostSlots > 0 ? `Lost slots, indicative: ${n(request.lostSlots)} (counted as 20' slots)` : "",
    "Figures from our loading plan; the weight is the cargo's as declared.",
  ];
  return lines.filter(Boolean).join("\n");
}

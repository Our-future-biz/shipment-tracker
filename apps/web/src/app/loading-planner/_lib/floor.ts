// The floor of one container as a set of free rectangles ("MaxRects"): the free rectangles overlap,
// and each is as large as it can be. Placing a piece cuts every free rectangle it touches.
// x runs across the container, z along it; both start at 0 in one corner.

export interface Rect {
  x: number;
  z: number;
  width: number;
  length: number;
}

export interface Floor {
  length: number;
  width: number;
  free: Rect[];
}

export interface Spot {
  x: number;
  z: number;
  /** How snugly the piece fits the free rectangle; lower is better. */
  score: number;
}

/**
 * How a free place is chosen. Each lays cargo out differently, and none is best for every cargo,
 * so the planner tries them all and keeps the best result.
 * - "snug": the free rectangle the piece fits most tightly (best short side).
 * - "front": the free place nearest the front wall, then nearest the left side.
 * - "area": the smallest free rectangle that takes the piece.
 * - "mirror": the first cargo line is laid out in two mirrored columns (see `mirroredSlots`),
 *   everything after it as "snug".
 * - "doors": the free place nearest the door end, the piece set against that end of it. Not one of
 *   the layouts tried: it is how a piece pinned to the doors is placed, whatever the layout.
 */
export type PlaceRule = "snug" | "front" | "area" | "mirror" | "doors";
export const PLACE_RULES: readonly PlaceRule[] = ["snug", "front", "area", "mirror"];

/** A place worked out in advance for one piece. */
export interface Slot {
  x: number;
  z: number;
  length: number;
  width: number;
  crosswise: boolean;
}

/**
 * The textbook layout for alike pieces that may turn: a column of pieces lengthwise followed by
 * pieces crosswise, and beside it the same column turned half round, so the wide crosswise pieces
 * of one column stand beside the narrow lengthwise pieces of the other. It is how ten 1,200 x 1,000
 * pallets go into a 20'. Returns the places of the fullest such layout, or none when the two
 * columns do not go side by side.
 */
export function mirroredSlots(floor: Floor, long: number, short: number): Slot[] {
  if (long === short || long + short > floor.width) return [];
  let best = { lengthwise: 0, crosswise: 0 };
  for (let lengthwise = 1; lengthwise * long <= floor.length; lengthwise++) {
    const crosswise = Math.floor((floor.length - lengthwise * long) / short);
    // The crosswise ends of the two columns must not meet, unless two of them fit side by side.
    const endsClear = 2 * long <= floor.width || lengthwise * long >= floor.length - lengthwise * long;
    if (crosswise > 0 && endsClear && lengthwise + crosswise > best.lengthwise + best.crosswise) best = { lengthwise, crosswise };
  }
  const column: Slot[] = [
    ...Array.from({ length: best.lengthwise }, (_, i) => ({ x: 0, z: i * long, length: long, width: short, crosswise: false })),
    ...Array.from({ length: best.crosswise }, (_, i) => ({ x: 0, z: best.lengthwise * long + i * short, length: short, width: long, crosswise: true })),
  ];
  const turned = column.map((slot) => ({ ...slot, x: floor.width - slot.x - slot.width, z: floor.length - slot.z - slot.length }));
  // Taken in turn from both columns, so a part-filled floor is evenly loaded.
  return column.flatMap((slot, i) => [slot, turned[i]!]);
}

/** One kind of place to lay out in two columns (see `twoColumns`): the ways a piece of it may sit, and how many places are wanted. */
export interface ColumnKind {
  ways: readonly { length: number; width: number; crosswise: boolean }[];
  count: number;
  /** Where it belongs along the container: 0 at the front wall, 1 anywhere, 2 at the doors. */
  rank: number;
}

/** A place of a two-column layout: which kind stands there. */
export interface ColumnSlot extends Slot {
  kind: number;
}

/** A layout being built: how far each column reaches, the width of its last place, and what it holds. */
interface Columns {
  ends: [number, number];
  /** The width of the last place of each column: only it can stand beside the next place of the other. */
  widths: [number, number];
  /** A column nothing more goes into. */
  closed: [boolean, boolean];
  /** Per column, the widest place at the doors, and the widest that is not at the front wall: nothing that belongs before them goes behind. */
  doors: [number, number];
  notFront: [number, number];
  used: number[];
  area: number;
  slot: ColumnSlot | null;
  before: Columns | null;
}

/** How many layouts are kept at each step of `twoColumns`: enough for the pallets and crates of a container, few enough to plan while typing. */
const COLUMN_BEAM = 24;

/**
 * Pieces of different sizes in two columns along the container, one against each side wall: every
 * next place goes into the column that reaches less far, beside whatever the other one still holds
 * there. The order in the two columns is free - long crates first in one and last in the other,
 * seven pallets crosswise beside six lengthwise - which places taken one by one never find. Many
 * layouts are built side by side and those wasting the least floor kept at every step. Returns the
 * fullest layout found, its places from the front wall on, and after it the others found that hold
 * just as much, in case one of them balances better. A piece wider than the floor (flat racks)
 * takes its whole width.
 */
export function twoColumns(floor: Pick<Floor, "length" | "width">, kinds: readonly ColumnKind[]): ColumnSlot[][] {
  const wanted = kinds.reduce((total, kind) => total + kind.count, 0);
  const start: Columns = { ends: [0, 0], widths: [0, 0], closed: [false, false], doors: [0, 0], notFront: [0, 0], used: kinds.map(() => 0), area: 0, slot: null, before: null };
  // Floor passed by and left empty, half the floor's width to a column.
  const wasted = (c: Columns) => ((c.ends[0] + c.ends[1]) * floor.width) / 2 - c.area;
  const fuller = (a: Columns, b: Columns) => a.area > b.area || (a.area === b.area && Math.max(...a.ends) < Math.max(...b.ends));

  /** The layout with one place more of a kind, or null where it does not go. */
  const withPlace = (c: Columns, column: 0 | 1, kind: number, way: ColumnKind["ways"][number]): Columns | null => {
    const other = column === 0 ? 1 : 0;
    const { rank } = kinds[kind]!;
    const width = Math.min(way.width, floor.width);
    // Beside the other column's last place only where both go side by side, else behind it.
    const z = c.ends[other] > c.ends[column] && width + c.widths[other] > floor.width ? c.ends[other] : c.ends[column];
    if (z + way.length > floor.length) return null;
    const behind = (widest: [number, number]) => widest[column] > 0 || (widest[other] > 0 && widest[other] + width > floor.width);
    if ((rank < 2 && behind(c.doors)) || (rank === 0 && behind(c.notFront))) return null;
    const set = (pair: [number, number], value: number): [number, number] => (column === 0 ? [value, pair[1]] : [pair[0], value]);
    const x = way.width >= floor.width ? Math.round((floor.width - way.width) / 2) : column === 0 ? 0 : floor.width - way.width;
    return {
      ends: set(c.ends, z + way.length),
      widths: set(c.widths, width),
      closed: c.closed,
      doors: rank === 2 ? set(c.doors, Math.max(c.doors[column], width)) : c.doors,
      notFront: rank > 0 ? set(c.notFront, Math.max(c.notFront[column], width)) : c.notFront,
      used: c.used.map((n, i) => (i === kind ? n + 1 : n)),
      area: c.area + way.length * width,
      slot: { x, z, length: way.length, width: way.width, crosswise: way.crosswise, kind },
      before: c,
    };
  };
  /** Every layout with one place more; a column that takes none is closed, and the other one tried. */
  const nextOf = (c: Columns): Columns[] => {
    const column: 0 | 1 = c.closed[0] || (!c.closed[1] && c.ends[1] < c.ends[0]) ? 1 : 0;
    if (c.closed[column]) return [];
    const next: Columns[] = [];
    kinds.forEach((kind, index) => {
      if (c.used[index]! >= kind.count) return;
      for (const way of kind.ways) {
        const more = withPlace(c, column, index, way);
        if (more) next.push(more);
      }
    });
    return next.length > 0 ? next : nextOf({ ...c, closed: column === 0 ? [true, c.closed[1]] : [c.closed[0], true] });
  };

  let best = start;
  let alike: Columns[] = [];
  let open = [start];
  for (let placed = 0; placed < wanted && open.length > 0; placed++) {
    const seen = new Set<string>();
    const next: { columns: Columns; waste: number }[] = [];
    for (const columns of open.flatMap(nextOf)) {
      const key = [columns.ends, columns.widths, columns.used, columns.doors, columns.notFront].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({ columns, waste: wasted(columns) });
      if (columns.area > best.area) alike = [];
      if (columns.area >= best.area) alike.push(columns);
      if (fuller(columns, best)) best = columns;
    }
    open = next.sort((a, b) => a.waste - b.waste).slice(0, COLUMN_BEAM).map((n) => n.columns);
  }
  const slotsOf = (columns: Columns): ColumnSlot[] => {
    const slots: ColumnSlot[] = [];
    for (let c: Columns | null = columns; c; c = c.before) if (c.slot) slots.push(c.slot);
    return slots.sort((a, b) => a.z - b.z || a.x - b.x);
  };
  return [best, ...alike.filter((columns) => columns !== best).slice(0, COLUMN_BEAM - 1)].map(slotsOf);
}

export const newFloor = (length: number, width: number): Floor => ({ length, width, free: [{ x: 0, z: 0, width, length }] });

/** A free place for a piece, with the free rectangle it is in. */
export interface PlaceSpot extends Spot {
  rect: Rect;
}

/** How well a free rectangle suits a piece needing `needLength` x `needWidth` of it, by the rule; lower is better. */
function scoreIn(rect: Rect, needLength: number, needWidth: number, rule: PlaceRule): number {
  if (rule === "front") return rect.z * 100_000 + rect.x;
  if (rule === "area") return rect.width * rect.length - needWidth * needLength;
  // The further its far end reaches, the better; then the nearest the left side.
  if (rule === "doors") return -(rect.z + rect.length) * 100_000 + rect.x;
  return Math.min(rect.width - needWidth, rect.length - needLength);
}

/** Of two places with these scores, whether the first comes first: the lower score; of equal ones, the rectangle nearest the start corner. */
const ranksFirst = (score: number, rect: Rect, than: PlaceSpot): boolean => score < than.score || (score === than.score && (rect.z < than.rect.z || (rect.z === than.rect.z && rect.x < than.rect.x)));

/** Whether the rule prefers place `a` to place `b`, as `findSpot` chooses. */
export const comesFirst = (a: PlaceSpot, b: PlaceSpot): boolean => ranksFirst(a.score, a.rect, b);

/**
 * A piece's place in a free rectangle: against its door end for "doors", at its start otherwise. A
 * piece wider or longer than the floor (flat racks only) needs the floor's whole width or length
 * and is centred on it, so its x or z comes out negative. Places are whole millimetres.
 */
function spotAt(rect: Rect, length: number, width: number, needLength: number, needWidth: number, rule: PlaceRule, score: number): PlaceSpot {
  const startZ = rule === "doors" ? rect.z + rect.length - needLength : rect.z;
  return { x: Math.round(rect.x + (needWidth - width) / 2), z: Math.round(startZ + (needLength - length) / 2), score, rect };
}

/**
 * The best free place for a piece of this size, or null when there is none. `allowed`, when given,
 * turns down places for other reasons than room (the planner's floor-load rule).
 */
export function findSpot(floor: Floor, length: number, width: number, rule: PlaceRule = "snug", allowed?: (x: number, z: number) => boolean): Spot | null {
  const needLength = Math.min(length, floor.length);
  const needWidth = Math.min(width, floor.width);
  let best: PlaceSpot | null = null;
  for (const rect of floor.free) {
    if (needLength > rect.length || needWidth > rect.width) continue;
    const score = scoreIn(rect, needLength, needWidth, rule);
    if (best && !ranksFirst(score, rect, best)) continue;
    const spot = spotAt(rect, length, width, needLength, needWidth, rule, score);
    if (!allowed || allowed(spot.x, spot.z)) best = spot;
  }
  return best && { x: best.x, z: best.z, score: best.score };
}

/** Every free place for a piece of this size, one in each free rectangle that takes it, as `findSpot` would set it there. */
export function freeSpots(floor: Floor, length: number, width: number, rule: PlaceRule): PlaceSpot[] {
  const needLength = Math.min(length, floor.length);
  const needWidth = Math.min(width, floor.width);
  return floor.free.filter((rect) => needLength <= rect.length && needWidth <= rect.width).map((rect) => spotAt(rect, length, width, needLength, needWidth, rule, scoreIn(rect, needLength, needWidth, rule)));
}

/** Whether a place on the floor is still free: some free rectangle holds it whole. */
export const isFree = (floor: Floor, place: Rect): boolean =>
  floor.free.some((r) => place.x >= r.x && place.z >= r.z && place.x + place.width <= r.x + r.width && place.z + place.length <= r.z + r.length);

/** Marks the part of the floor under a piece as used. */
export function occupy(floor: Floor, spot: Spot, length: number, width: number): void {
  const x0 = Math.max(0, spot.x);
  const z0 = Math.max(0, spot.z);
  const x1 = Math.min(floor.width, spot.x + width);
  const z1 = Math.min(floor.length, spot.z + length);

  // The free rectangles the piece does not touch, and the parts of those it cuts (`cut`).
  const next: { rect: Rect; cut: boolean }[] = [];
  for (const rect of floor.free) {
    const rx1 = rect.x + rect.width;
    const rz1 = rect.z + rect.length;
    const apart = x0 >= rx1 || x1 <= rect.x || z0 >= rz1 || z1 <= rect.z;
    if (apart) {
      next.push({ rect, cut: false });
      continue;
    }
    if (x0 > rect.x) next.push({ rect: { x: rect.x, z: rect.z, width: x0 - rect.x, length: rect.length }, cut: true });
    if (x1 < rx1) next.push({ rect: { x: x1, z: rect.z, width: rx1 - x1, length: rect.length }, cut: true });
    if (z0 > rect.z) next.push({ rect: { x: rect.x, z: rect.z, width: rect.width, length: z0 - rect.z }, cut: true });
    if (z1 < rz1) next.push({ rect: { x: rect.x, z: z1, width: rect.width, length: rz1 - z1 }, cut: true });
  }
  // Keep only the rectangles no other rectangle contains. Only a cut part can be contained: the
  // untouched ones contained none of each other before, and a cut part lies inside a rectangle that
  // is gone, so none of them lies inside a cut part either.
  const inside = (a: Rect, b: Rect) => a.x >= b.x && a.z >= b.z && a.x + a.width <= b.x + b.width && a.z + a.length <= b.z + b.length;
  floor.free = next
    .filter((a, i) => !a.cut || !next.some((b, j) => i !== j && inside(a.rect, b.rect) && (!inside(b.rect, a.rect) || j < i)))
    .map((a) => a.rect);
}

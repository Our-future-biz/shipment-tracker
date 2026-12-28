import { balanceLimits, floorHolds, floorOverloads, loadBedding, stackCorner } from "./balance";
import { usableLength, type ContainerSpec } from "./containers";
import type { Footprint } from "./gauge";
import type { PlacedPiece } from "./plan";

// A second look at a load that came out of balance or lost a pin to an end (LP30-1627 to 1632, and
// loads without pins such as long rods beside pallets). The packing fills a container from the front
// wall and then moves whole bands of it; here the places themselves are looked through: which piece
// goes in next, which way round, at which side. Pure, and the same cargo always gives the same answer.

/** A way a stack may lie, with its centre of gravity from its own corner. */
interface Way extends Pick<Footprint, "length" | "width" | "crosswise"> {
  cogX: number;
  cogZ: number;
}

/** What stands on one spot of the floor: it moves as one. */
interface Stack {
  pieces: PlacedPiece[];
  weightKg: number;
  /** Its place along the container: 0 pinned to the front wall, 2 pinned to the doors, 1 any other. */
  rank: number;
  /** The ways it may lie; only the way it lies when something stands on it. */
  ways: Way[];
  /** Alike stacks may change places without any difference. */
  kind: string;
}

/** A stack where it stands: x across, z along. */
interface Place {
  stack: Stack;
  way: Way;
  x: number;
  z: number;
}

/** How good a layout is: pinned pieces away from their end, and how far past the limits its centre of gravity is, along and across, in shares of them, and in all; 0 in balance. */
interface Score {
  away: number;
  along: number;
  across: number;
  past: number;
}

/** Up to this many stacks every layout is looked through; with more, a fair number of them. */
const ALL_LAYOUTS_UP_TO = 4;
/** A layout in balance is nearly always among the first hundred; the rest are for a load that cannot be balanced, to come as near as it can, or that balances only on more stretches of floor to bed than it had. */
const MOST_SAMPLES = 1500;
/** The time a load may take, as stacks times layouts: one of very many stacks is tried in fewer. */
const MOST_PLACED = 12_000;
/** With more stacks than this only the load as it stands is moved to the middle, and with very many not even that. */
const MOST_TO_LAY_OUT = 120;
const MOST_STACKS = 400;
/** A load still out of balance changes only for getting this much nearer, in shares of the limits: about 10 cm along the container. */
const WORTH_MOVING = 0.15;

const crosses = (from: number, to: number, otherFrom: number, otherTo: number) => from < otherTo && otherFrom < to;

function stacksOf(pieces: readonly PlacedPiece[], rankOf: (lineId: string) => number, waysOf: (lineId: string) => Footprint[]): Stack[] {
  const spots = new Map<string, PlacedPiece[]>();
  for (const piece of pieces) {
    const { x, z } = stackCorner(piece);
    const key = `${x}|${z}`;
    spots.set(key, [...(spots.get(key) ?? []), piece]);
  }
  return [...spots.values()].map((spot) => {
    const base = spot.find((p) => p.y === 0) ?? spot[0]!;
    const weightKg = spot.reduce((total, p) => total + p.weightKg, 0);
    // Pieces on top may stand off the middle of the one under them, so the centre is worked out, not assumed.
    const centre = (at: (p: PlacedPiece) => number, middle: number) => (weightKg === 0 ? middle : spot.reduce((total, p) => total + at(p) * p.weightKg, 0) / weightKg);
    const own: Way = {
      length: base.length,
      width: base.width,
      crosswise: base.crosswise,
      cogX: centre((p) => p.x - base.x + p.width / 2, base.width / 2),
      cogZ: centre((p) => p.z - base.z + p.length / 2, base.length / 2),
    };
    const ways = spot.length > 1 ? [own] : waysOf(base.lineId).map(({ length, width, crosswise }) => ({ length, width, crosswise, cogX: width / 2, cogZ: length / 2 }));
    return { pieces: [base, ...spot.filter((p) => p !== base)], weightKg, rank: rankOf(base.lineId), ways: ways.length > 0 ? ways : [own], kind: `${spot.map((p) => p.lineId).sort().join("+")}|${weightKg}` };
  });
}

/** How far the centre of gravity of the places is off `middle`, along an axis. */
const offMiddle = (places: readonly Place[], middle: number, at: (p: Place) => number): number => {
  let [weight, moment] = [0, 0];
  for (const p of places) {
    weight += p.stack.weightKg;
    moment += at(p) * p.stack.weightKg;
  }
  return weight === 0 ? 0 : moment / weight - middle;
};

const alongOf = (p: Place) => p.z + p.way.cogZ;
const acrossOf = (p: Place) => p.x + p.way.cogX;

/** How many pinned stacks have other cargo between them and their end (plan.ts piecesNotKept). */
const awayFromEnd = (places: readonly Place[]): number =>
  places.filter(
    (p) =>
      p.stack.rank !== 1 &&
      places.some(
        (other) => other.stack.rank !== p.stack.rank && crosses(p.x, p.x + p.way.width, other.x, other.x + other.way.width) && (p.stack.rank === 0 ? other.z + other.way.length <= p.z : other.z >= p.z + p.way.length),
      ),
  ).length;

/**
 * How far the other cargo reaches in among the pinned stacks, in mm: 0 where all of it ends before
 * the first piece pinned to the doors and starts behind the last one pinned to the front wall.
 */
const mixedIn = (places: readonly Place[]): number =>
  places.reduce((total, p) => {
    if (p.stack.rank === 1) return total;
    const past = places.filter((other) => other.stack.rank !== p.stack.rank).map((other) => (p.stack.rank === 0 ? p.z + p.way.length - other.z : other.z + other.way.length - p.z));
    return total + Math.max(0, ...past);
  }, 0);

/**
 * Moves the stacks towards the middle, each as far as the free floor beside it allows, the heaviest
 * first, until the load is in the middle. Along the container the whole load slides first, and only
 * what is then still over the limit is made up by single stacks, so no more gaps open than needed.
 */
function towardsMiddle(places: Place[], container: ContainerSpec): void {
  const midX = container.internalW / 2;
  const midZ = container.internalL / 2;
  const weight = places.reduce((total, p) => total + p.stack.weightKg, 0);
  const heaviestFirst = [...places].sort((a, b) => b.stack.weightKg - a.stack.weightKg);
  const pinned = awayFromEnd(places);

  const room = [-Math.min(...places.map((p) => p.z)), usableLength(container) - Math.max(...places.map((p) => p.z + p.way.length))] as const;
  const slide = Math.round(Math.min(room[1], Math.max(room[0], -offMiddle(places, midZ, alongOf))));
  for (const p of places) p.z += slide;

  const limit = balanceLimits(container).alongMm;
  // Those nearest the end the load is to move to go first: they make room for the ones behind them.
  const off = offMiddle(places, midZ, alongOf);
  const inTurn = Math.abs(off) <= limit ? [] : [...places].sort((a, b) => (off < 0 ? b.z + b.way.length - (a.z + a.way.length) : a.z - b.z));
  for (const p of inTurn) {
    const now = offMiddle(places, midZ, alongOf);
    if (Math.abs(now) <= limit) break;
    // To just inside the limit, a tenth of it to spare.
    const wanted = (-(now - Math.sign(now) * limit * 0.9) * weight) / (p.stack.weightKg || 1);
    // As far as the stacks in line with it leave free, before it and behind it.
    let [least, end] = [0, usableLength(container)];
    for (const other of places) {
      if (other === p || !crosses(p.x, p.x + p.way.width, other.x, other.x + other.way.width)) continue;
      if (other.z + other.way.length <= p.z) least = Math.max(least, other.z + other.way.length);
      else if (other.z >= p.z + p.way.length) end = Math.min(end, other.z);
    }
    const most = end - p.way.length;
    if (most < least) continue;
    p.z = Math.round(Math.min(most, Math.max(least, p.z + wanted)));
  }

  for (const p of heaviestFirst) {
    const wanted = (-offMiddle(places, midX, acrossOf) * weight) / (p.stack.weightKg || 1);
    if (Math.abs(wanted) < 1) break;
    let [least, end] = [0, container.internalW];
    for (const other of places) {
      if (other === p || !crosses(p.z, p.z + p.way.length, other.z, other.z + other.way.length)) continue;
      if (other.x + other.way.width <= p.x) least = Math.max(least, other.x + other.way.width);
      else if (other.x >= p.x + p.way.width) end = Math.min(end, other.x);
    }
    const most = end - p.way.width;
    const was = p.x;
    p.x = Math.round(Math.min(most, Math.max(least, p.x + wanted)));
    if (awayFromEnd(places) > pinned) p.x = was;
  }
}

/** The pieces of the places, as the plan holds them. */
const piecesOf = (places: readonly Place[]): PlacedPiece[] =>
  places.flatMap(({ stack, way, x, z }) =>
    stack.pieces.map((piece, index) => ({ ...piece, ...(index === 0 ? { length: way.length, width: way.width, crosswise: way.crosswise } : {}), x: x + (piece.onBase?.x ?? 0), z: z + (piece.onBase?.z ?? 0) })),
  );

const scoreOf = (places: readonly Place[], container: ContainerSpec): Score => {
  const limits = balanceLimits(container);
  const past = (off: number, limit: number) => Math.max(0, Math.abs(off) / limit - 1);
  const along = past(offMiddle(places, container.internalL / 2, alongOf), limits.alongMm);
  const across = past(offMiddle(places, container.internalW / 2, acrossOf), limits.acrossMm);
  return { away: awayFromEnd(places), along, across, past: along + across };
};

/** Fewer pinned pieces away from their end; with as many, in balance where the other is not, or clearly nearer to it. */
const better = (a: Score, b: Score): boolean => a.away < b.away || (a.away === b.away && b.past > 0 && (a.past === 0 || a.past < b.past - WORTH_MOVING));

/** A row of numbers below 1, always the same one. */
function numbers(): () => number {
  let seed = 1;
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}

/**
 * Every way to load the stacks from the front wall on, or `samples` of them: those pinned to the
 * front wall first, those pinned to the doors last, each at a side or in the middle, as far in as
 * what stands before it allows. So every layout given keeps its pins. Ends when `visit` says so.
 */
function eachLayout(stacks: readonly Stack[], container: ContainerSpec, samples: number | null, visit: (places: Place[]) => boolean): void {
  const length = usableLength(container);
  // The places each way of a stack is tried at across the floor: both sides and the middle.
  const across = new Map<Way, number[]>();
  for (const way of new Set(stacks.flatMap((stack) => stack.ways))) {
    const side = container.internalW - way.width;
    across.set(way, side < 0 ? [] : [...new Set([0, side, Math.round(side / 2)])]);
  }
  const options = (left: readonly Stack[], placed: readonly Place[]): Place[] => {
    let rank = Infinity;
    for (const stack of left) rank = Math.min(rank, stack.rank);
    const seen = new Set<string>();
    const open: Place[] = [];
    for (const stack of left) {
      if (stack.rank !== rank || seen.has(stack.kind)) continue;
      seen.add(stack.kind);
      for (const way of stack.ways) {
        for (const x of across.get(way)!) {
          let z = 0;
          for (const p of placed) if (crosses(x, x + way.width, p.x, p.x + p.way.width)) z = Math.max(z, p.z + p.way.length);
          if (z + way.length <= length) open.push({ stack, way, x, z });
        }
      }
    }
    return open;
  };
  if (samples === null) {
    const walk = (left: readonly Stack[], placed: Place[]): boolean => (left.length === 0 ? visit(placed) : options(left, placed).some((option) => walk(left.filter((s) => s !== option.stack), [...placed, option])));
    walk(stacks, []);
    return;
  }
  const random = numbers();
  for (let i = 0; i < samples; i++) {
    let left = stacks;
    const placed: Place[] = [];
    while (left.length > 0) {
      const open = options(left, placed);
      if (open.length === 0) break;
      // Two at random, and the one farther in: few layouts of a full container go in otherwise.
      const [a, b] = [open[Math.floor(random() * open.length)]!, open[Math.floor(random() * open.length)]!];
      const option = b.z + b.way.length < a.z + a.way.length ? b : a;
      placed.push(option);
      left = left.filter((s) => s !== option.stack);
    }
    if (left.length === 0 && visit(placed)) return;
  }
}

/**
 * The pieces of a load arranged better, or null when none better is found: fewer pinned pieces away
 * from their end, or as few and in balance where the load was not (or clearly nearer to it). Never on
 * a floor that then needs more bedding, nor with other cargo reaching further in among the pinned:
 * cargo pinned to the doors after all the rest stays after it. A load with cargo standing out over
 * its floor stays as it is.
 *
 * Bringing a load into balance should not turn one bedding instruction into several, so the
 * overloaded stretches of floor (floorOverloads) count next: still out of balance, a layout never has
 * more of them than the load as it stands; in balance, of two with as many pins kept the one with
 * fewer wins. The search ends at the first layout with every pin kept, in balance and with no more
 * stretches than the load had. Where no layout in balance has so few, the one in balance with the
 * fewest is given: balance comes first.
 *
 * `rankOf`: 0 for a line pinned to the front wall, 2 to the doors, 1 for any other. `waysOf`: the
 * ways a line may lie in this container. `allowed`: whether the load may stand so for all else than
 * its pins, balance and floor. `share`: how much of the usual number of layouts is tried,
 * for a load of more than a few stacks.
 */
export function rearranged(pieces: readonly PlacedPiece[], container: ContainerSpec, rankOf: (lineId: string) => number, waysOf: (lineId: string) => Footprint[], allowed: (moved: PlacedPiece[]) => boolean, share = 1): PlacedPiece[] | null {
  if (pieces.some((p) => p.x < 0 || p.z < 0 || p.x + p.width > container.internalW || p.z + p.length > container.internalL)) return null;
  const stacks = stacksOf(pieces, rankOf, waysOf);
  if (stacks.length < 2 || stacks.length > MOST_STACKS) return null;

  const asPlanned: Place[] = stacks.map((stack) => {
    const { x, z, length, width } = stack.pieces[0]!;
    const way = stack.ways.find((w) => w.length === length && w.width === width) ?? stack.ways[0]!;
    return { stack, way, x, z };
  });
  const asLoaded = [...pieces];
  const bedding = loadBedding({ container, pieces: asLoaded }, true);
  const overloads = (moved: PlacedPiece[]) => floorOverloads({ container, pieces: moved, totalWeightKg: 0 }).length;
  const ownOverloads = overloads(asLoaded);
  const mixed = mixedIn(asPlanned);
  const start = scoreOf(asPlanned, container);
  let [best, bestOverloads] = [start, ownOverloads];
  let found: PlacedPiece[] | null = null;
  /** Weighs a layout, its stacks moved to the middle; true when nothing is left to improve. */
  const consider = (layout: readonly Place[]): boolean => {
    const places = layout.map((p) => ({ ...p }));
    towardsMiddle(places, container);
    const score = scoreOf(places, container);
    // In balance with as many pins kept as the layout found: it can win only on fewer stretches of floor to bed.
    const asGood = found !== null && score.away === best.away && score.past === 0 && best.past === 0;
    if ((!asGood && !better(score, best)) || mixedIn(places) > mixed) return false;
    // One way within its limit stays so: it is not given up to come nearer the other way.
    if (score.away === start.away && ((start.along === 0 && score.along > 0) || (start.across === 0 && score.across > 0))) return false;
    const moved = piecesOf(places);
    if (!floorHolds(moved, container)) return false;
    // A layout as good is weighed on its stretches before its bedding: most have no fewer, and are left at that.
    let stretches = asGood ? overloads(moved) : null;
    if (stretches !== null && stretches >= bestOverloads) return false;
    if (loadBedding({ container, pieces: moved }, true) > bedding) return false;
    stretches ??= overloads(moved);
    if (score.past > 0 && stretches > ownOverloads) return false;
    if (!allowed(moved)) return false;
    [best, bestOverloads, found] = [score, stretches, moved];
    return best.away === 0 && best.past === 0 && bestOverloads <= ownOverloads;
  };
  // The load as it stands, its stacks only moved, before any other layout of it.
  if (!consider(asPlanned) && stacks.length <= MOST_TO_LAY_OUT) {
    eachLayout(stacks, container, stacks.length <= ALL_LAYOUTS_UP_TO ? null : Math.ceil(Math.min(MOST_SAMPLES, MOST_PLACED / stacks.length) * share), consider);
  }
  return found;
}

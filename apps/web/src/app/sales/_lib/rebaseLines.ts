// "Re-apply my changes" of a list of lines - buying, selling, containers, packages - onto the version
// a colleague saved meanwhile, line by line (rebaseChanges). Most lines carry no id of their own, so what
// became of a line is worked out by comparing the list as it was with each of the two newer ones.

type Line = unknown;
type Same = (a: Line, b: Line) => boolean;

/** What a line is of, for finding it again once it was changed: its charge or kind and its description. */
function nameOf(line: Line): string {
  if (!line || typeof line !== "object") return String(line ?? "");
  const { type, description } = line as { type?: unknown; description?: unknown };
  return [...new Set([type, description].map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean))].join(" · ");
}

/** A name a line or container carries for other lines to point at it by (`pairId`, `pickId`, `id`); "" for none. */
function idOf(line: Line, key: "id" | "pairId" | "pickId" | "tariffRef"): string {
  const value = line && typeof line === "object" ? (line as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : "";
}

// Where each line of `before` stands in `after`; -1 for one that is gone. The lines that stayed as
// they were are found first (the longest common run of them), then those with the same pairId; between
// two of the first, as many lines as before are the same lines changed - unless their pairIds say they
// are not - and otherwise a line is found by its name.
function whereabouts(before: readonly Line[], after: readonly Line[], same: Same): number[] {
  const run = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      run[i]![j] = same(before[i], after[j]) ? run[i + 1]![j + 1]! + 1 : Math.max(run[i + 1]![j]!, run[i]![j + 1]!);
    }
  }
  const at = new Array<number>(before.length).fill(-1);
  const anchors: [number, number][] = [];
  let [i, j] = [0, 0];
  while (i < before.length && j < after.length) {
    if (same(before[i], after[j])) {
      at[i] = j;
      anchors.push([i++, j++]);
    } else if (run[i + 1]![j]! >= run[i]![j + 1]!) i++;
    else j++;
  }
  const taken = new Set(at.filter((k) => k >= 0));
  const take = (from: number, to: number) => {
    at[from] = to;
    taken.add(to);
  };
  before.forEach((line, k) => {
    const pair = idOf(line, "pairId");
    if (at[k]! >= 0 || !pair) return;
    const found = after.findIndex((l, m) => !taken.has(m) && idOf(l, "pairId") === pair);
    if (found >= 0) take(k, found);
  });
  const unlike = (a: Line, b: Line) => !!idOf(a, "pairId") && !!idOf(b, "pairId") && idOf(a, "pairId") !== idOf(b, "pairId") && nameOf(a) !== nameOf(b);
  const pair = (fromI: number, toI: number, fromJ: number, toJ: number) => {
    const old = Array.from({ length: toI - fromI }, (_, k) => fromI + k).filter((k) => at[k]! < 0);
    const free = Array.from({ length: toJ - fromJ }, (_, k) => fromJ + k).filter((k) => !taken.has(k));
    if (old.length === free.length) {
      old.forEach((k, n) => {
        if (!unlike(before[k], after[free[n]!])) take(k, free[n]!);
      });
      return;
    }
    for (const k of old) {
      const found = free.find((m) => !taken.has(m) && nameOf(after[m]) === nameOf(before[k]));
      if (found !== undefined) take(k, found);
    }
  };
  let [gapI, gapJ] = [0, 0];
  for (const [atI, atJ] of [...anchors, [before.length, after.length] as [number, number]]) {
    pair(gapI, atI, gapJ, atJ);
    [gapI, gapJ] = [atI + 1, atJ + 1];
  }
  return at;
}

/**
 * The three versions of a list with one name (`key`) for each line that had none before and was given one
 * since: a container line by a tariff pick, a buying line as its selling line was made. Both sides may have
 * named it, each its own way; the stored name stays. `renamed`: the names given here that gave way, for
 * what points at them. Without this a container changed here lost the name a colleague's tariff counts it
 * by (the freight went to 0), and one charge copied to selling in both tabs was sold twice.
 */
export function alignIds<T>(before: readonly T[], mine: readonly T[], theirs: readonly T[], key: "id" | "pairId", same: Same): { before: T[]; mine: T[]; theirs: T[]; renamed: Map<string, string> } {
  const bare = (line: Line) => (line && typeof line === "object" ? { ...line, [key]: undefined } : line);
  const alike: Same = (a, b) => same(bare(a), bare(b));
  const [inMine, inTheirs] = [whereabouts(before, mine, alike), whereabouts(before, theirs, alike)];
  const out = { before: [...before], mine: [...mine], theirs: [...theirs], renamed: new Map<string, string>() };
  before.forEach((line, i) => {
    const [m, t] = [inMine[i]!, inTheirs[i]!];
    const [here, there] = [m >= 0 ? idOf(mine[m], key) : "", t >= 0 ? idOf(theirs[t], key) : ""];
    const name = there || here;
    if (idOf(line, key) || !name) return;
    out.before[i] = { ...line, [key]: name };
    if (m >= 0) out.mine[m] = { ...mine[m]!, [key]: name };
    if (t >= 0) out.theirs[t] = { ...theirs[t]!, [key]: name };
    if (here && here !== name) out.renamed.set(here, name);
  });
  return out;
}

/** What became of the lines both sides had or added, by name. */
export interface MergedLines<T> {
  lines: T[];
  /** Touched on both sides: the line is as it was changed here (kept, when it was removed there). */
  both: string[];
  /** Removed here, changed by the colleague: it stays as the colleague has it. */
  kept: string[];
  /** Added on both sides under one name, not alike: both are there, and may be one charge twice. */
  twice: string[];
}

/**
 * The lines of `theirs`, the newer stored version, with what `mine` changed of `before` put on top: a
 * line changed, added or removed here is so again, and every line a colleague changed or added stays -
 * but for what this page has its own answer to: a line added on both sides for one charge (one pairId),
 * and the lines of the colleague's tariff where another tariff was picked here on the same line.
 */
export function mergeLines<T>(before: readonly T[], mine: readonly T[], theirs: readonly T[], same: Same): MergedLines<T> {
  const inMine = whereabouts(before, mine, same);
  const inTheirs = whereabouts(before, theirs, same);
  const both: string[] = [];
  const kept: string[] = [];
  const twice: string[] = [];
  const addedHere = new Set(mine.flatMap((_, m) => (inMine.includes(m) ? [] : [m])));
  const pairsHere = new Set([...addedHere].map((m) => idOf(mine[m], "pairId")).filter(Boolean));
  // The colleague's picks a pick made here replaces: a pick's lines go together (one pickId).
  const replacedPicks = new Set(
    before.flatMap((line, i) => {
      const [own, their] = [mine[inMine[i]!], theirs[inTheirs[i]!]];
      if (own === undefined || their === undefined || same(own, their) || same(their, line)) return [];
      const pickedHere = !!idOf(own, "pickId") && idOf(own, "tariffRef") !== idOf(line, "tariffRef");
      return pickedHere && idOf(their, "pickId") ? [idOf(their, "pickId")] : [];
    }),
  );
  const out: { line: T; mine?: number }[] = [];
  const addedThere: T[] = [];
  theirs.forEach((line, j) => {
    const i = inTheirs.indexOf(j);
    if (i < 0) {
      if (replacedPicks.has(idOf(line, "pickId"))) return;
      const pair = idOf(line, "pairId");
      if (!pair || !pairsHere.has(pair)) {
        addedThere.push(line);
        return out.push({ line });
      }
      // One charge added on both sides: once, as it was added here.
      const m = [...addedHere].find((k) => idOf(mine[k], "pairId") === pair && !out.some((o) => o.mine === k));
      if (m === undefined) return;
      if (!same(mine[m], line)) both.push(nameOf(mine[m]));
      return out.push({ line: mine[m]!, mine: m });
    }
    const own = inMine[i]!;
    const changedThere = !same(line, before[i]);
    if (own < 0) {
      if (!changedThere || replacedPicks.has(idOf(line, "pickId"))) return;
      kept.push(nameOf(line));
      return out.push({ line });
    }
    const changedHere = !same(mine[own], before[i]);
    if (changedHere && changedThere && !same(mine[own], line)) {
      // Another charge put in the line's place there is gone with it: named too.
      const [here, there] = [nameOf(mine[own]), nameOf(line)];
      both.push(there && there !== here ? `${here} (${there} there)` : here);
    }
    out.push({ line: changedHere ? mine[own]! : line, mine: own });
  });
  // The lines only this page has, each behind the line it stood behind here.
  let last = -1;
  mine.forEach((line, m) => {
    const placed = out.findIndex((o) => o.mine === m);
    if (placed >= 0) {
      last = placed;
      return;
    }
    const i = inMine.indexOf(m);
    // Removed there: kept only when it was changed here.
    if (i >= 0 && same(line, before[i])) return;
    if (i >= 0) both.push(nameOf(line));
    // Added on both sides alike: once.
    else if (addedThere.some((added) => same(added, line))) return;
    else if (nameOf(line) && addedThere.some((added) => nameOf(added) === nameOf(line))) twice.push(nameOf(line));
    out.splice(++last, 0, { line, mine: m });
  });
  return { lines: out.map((o) => o.line), both, kept, twice };
}

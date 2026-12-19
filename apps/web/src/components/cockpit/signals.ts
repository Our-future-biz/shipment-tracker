// The signal tiles of a managers' cockpit (Shipments → Managers, Trucking → Managers): a tag on a row
// says what kind of signal it is, a tile counts the rows with a tag of its kinds and, clicked, narrows
// the two cards to them. What is the same on every page is here; each page brings its own families.

/** What a signal tile stands for: one kind of tag, or a few that are worked on together. */
export interface CockpitSignalFamily {
  /** The value of ?signal= in the address. */
  key: string;
  /** The tags' kinds the family holds; a row with any of them is one of its rows. */
  kinds: readonly string[];
  /** The tile's label. */
  label: string;
  /** What the "Showing only" chip says, where the cards then hold more than the tile's label names. */
  showing?: string;
  /** What the tile counts, in one line, shown on hover. */
  hint: string;
  /** A second line on hover: what a click shows beyond the figure, or where the work is done. */
  note?: string;
}

/** A tag as the tiles read it: by its kind (a tag from before the tiles has none). */
export interface KindTag {
  kind?: string;
}

/** Whether a tag is one of the family's. */
export const isOf = (family: CockpitSignalFamily) => (tag: KindTag) => !!tag.kind && family.kinds.includes(tag.kind);

/** What the cards are narrowed to, as the chip and the dialog's title name it. */
export const showingLabel = (family: CockpitSignalFamily): string => family.showing ?? family.label;

/** How many tags a card's row shows before "+N more"; the dialog shows them all. */
export const CARD_TAG_LIMIT = 4;

/**
 * The tags a row shows: the server's order (the urgent ones first), with the tags of the family
 * the cards are narrowed to in front - so the reason a row is listed is never behind "+N more".
 * `more` holds what did not fit under `limit`.
 */
export function tagsShown<T extends KindTag>(tags: readonly T[], family: CockpitSignalFamily | null, limit = Infinity): { shown: T[]; more: T[] } {
  const ordered = family ? [...tags.filter(isOf(family)), ...tags.filter((t) => !isOf(family)(t))] : [...tags];
  return { shown: ordered.slice(0, limit), more: ordered.slice(limit) };
}

/**
 * The parts that could not be read, as one line. With commas between them - with semicolons when
 * a part's own name has a comma ("tracking events (Closing, holds…)").
 */
export const notKnownText = (parts: readonly string[]): string => parts.join(parts.some((p) => p.includes(",")) ? "; " : ", ");

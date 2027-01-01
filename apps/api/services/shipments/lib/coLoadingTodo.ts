// What is kept "To put right by hand" on a Co-Loading sailing (Council Outlay 19, T2). The steps on a sailing (link, mark,
// move, remove, its stage) answer with notes, each a sentence: most say what was not written, a few only what was done or
// where a day comes from. The first are kept until somebody ticks them; the second were said and need nobody. Pure.

/** Notes that only tell, by their wording: anything worded otherwise is kept, so nothing that needs a hand is lost. */
const ONLY_TELLS: readonly RegExp[] = [
  /: taken off it as the box's - /,
  / is in another Master Job: its actual departure comes from there\.$/,
  / still on the Master Job of .+: its Master B\/L and dates keep being written to /,
  /: its .+ (?:was|were) taken off - it did not sail in /,
  / was taken off this sailing meanwhile: the actual departure .+ was not left on it\.$/,
  /^The sailing has no departure date: no actual departure was cleared\.$/,
  / was marked Short-shipped, so it keeps its own dates on the Master Job /,
];

/** The notes to keep, each once. */
export const toPutRight = (notes: readonly string[]): string[] => [...new Set(notes.map((n) => n.trim()).filter((n) => n && !ONLY_TELLS.some((tells) => tells.test(n))))];

/** How many of the ticked ones a sailing's page still shows, the last ticked first. */
export const DONE_SHOWN = 20;

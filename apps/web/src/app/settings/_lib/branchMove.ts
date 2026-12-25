/** What the question before a branch moves to another country says; `notices`: null when they could not be counted. */
export function branchMoveText(name: string, from: string, to: string, notices: number | null): string {
  const both = `for both ${from} and this branch`;
  const lost =
    notices === null
      ? `Its users stop seeing the notices ${both}. How many there are could not be checked.`
      : `Its users stop seeing ${notices} ${notices === 1 ? "notice" : "notices"} ${both}.`;
  return `Move ${name} from ${from} to ${to}? ${lost}`;
}

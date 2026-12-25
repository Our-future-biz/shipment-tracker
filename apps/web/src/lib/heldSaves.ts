import { changedMeanwhile } from "./changedMeanwhile";

// Saves of one record go out one after another, each held to the values the person saw (`expected`). A field changed
// again while its save is on its way was opened on the value of that save. Is the save then refused, the server never
// had that value: the next one is held to what the refused one was held to, or the person's own correction would be
// refused as somebody else's change. Is it saved in other words ("12,75" as 12.75, a name trimmed), the next one is
// held to those the server answered with. A colleague's change differs from that too, and is refused as before.

export interface HeldRequest {
  expected?: Record<string, string>;
}

const text = (value: unknown): string => (value == null ? "" : String(value));

/** Values the screen showed and the server does not have (`shown`), and what it has instead. */
interface Instead {
  shown: Record<string, string>;
  has: Record<string, string>;
}

/** The single values a request writes; its lists (containers) are held in their own way. */
const written = (request: HeldRequest): Record<string, string> =>
  Object.fromEntries(Object.entries(request).flatMap(([field, value]) => (typeof value === "object" && value !== null ? [] : [[field, text(value)]])));

/** What a save is held to: the values the server never had (`past`, the oldest first) are replaced by those it has. */
function heldAfter(expected: Record<string, string>, past: readonly Instead[]): Record<string, string> {
  let held = expected;
  for (const { shown, has } of [...past].reverse()) {
    const own = Object.keys(held).filter((field) => shown[field] === held[field]);
    if (own.length === 0) continue;
    const rest = Object.fromEntries(Object.entries(held).filter(([field]) => !own.includes(field)));
    held = { ...rest, ...has };
  }
  return held;
}

/** The fields the server saved in other words than they were sent, or changed along with them (a Customs Office dropped). */
function rewritten(request: HeldRequest, answered: object): Instead {
  const now = answered as Record<string, unknown>;
  const sent = written(request);
  // A field that was not sent counts only when it was emptied: any other value in it is a colleague's.
  const changed = ([field, value]: [string, string]) => field in now && text(now[field]) !== value && (field in sent || text(now[field]) === "");
  const shown = Object.fromEntries(Object.entries({ ...request.expected, ...sent }).filter(changed));
  return { shown, has: Object.fromEntries(Object.keys(shown).map((field) => [field, text(now[field])])) };
}

// By record, as long as it is about the field's last save: a field may have been opened on such a value before the
// answer came, and be left long after it.
const instead = new Map<string, Instead[]>();

/**
 * Sends the save once its turn has come (call it as the queue runs it), held to what the server can have by then.
 * `request.expected` is changed to that, so the caller asking the same again (a confirmed duplicate) is held to it too.
 */
export async function sendHeld<R extends HeldRequest, T>(
  id: string,
  request: R,
  send: (request: R) => Promise<T>,
  /** The record as the server answered with it. */
  recordOf: (answer: T) => object,
): Promise<T> {
  const past = instead.get(id) ?? [];
  const seen = request.expected;
  if (seen) request.expected = heldAfter(seen, past);
  // Once its fields were saved, or a colleague's value in them was shown, what was before says nothing of them.
  const others = past.filter((p) => !Object.keys(p.shown).some((field) => field in request));
  try {
    const answer = await send(request).catch((err: unknown) => {
      // The server may have the value after all: a save whose answer was lost, or a colleague entered the refused one
      // since. What the person saw is then what is there, and nobody changed it.
      if (request.expected === seen || changedMeanwhile(err).length === 0) throw err;
      request.expected = seen;
      return send(request);
    });
    const words = rewritten(request, recordOf(answer));
    instead.set(id, Object.keys(words.shown).length > 0 ? [...others, words] : others);
    return answer;
  } catch (err) {
    instead.set(id, changedMeanwhile(err).length > 0 ? others : [...past, { shown: written(request), has: request.expected ?? {} }]);
    throw err;
  }
}

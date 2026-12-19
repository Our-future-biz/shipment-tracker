// The one clock of the bell (Owl Council 4, step 8): what it shows is read again on the same beat, so the
// reads of a beat go as one request (lib/bellRead). Each query used to keep its own timer, restarted
// whenever its answer came, and they drifted apart.

export const BEAT_MS = 15_000;

export interface BeatReader {
  everyMs: number;
  read: () => void;
}

/** `hidden`: nobody looks at the page, so nothing is asked (as react-query's own timers do). */
export function createBeat(hidden: () => boolean) {
  const readers = new Set<BeatReader>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let beat = 0;

  function tick() {
    beat += 1;
    if (hidden()) return;
    for (const r of readers) if (beat % Math.max(1, Math.round(r.everyMs / BEAT_MS)) === 0) r.read();
  }

  /** Reads `reader` on every beat it is due; the answer takes it off again. */
  return (reader: BeatReader): (() => void) => {
    readers.add(reader);
    timer ??= setInterval(tick, BEAT_MS);
    return () => {
      readers.delete(reader);
      if (readers.size || !timer) return;
      clearInterval(timer);
      timer = null;
      beat = 0;
    };
  };
}

export const onBellBeat = createBeat(() => typeof document !== "undefined" && document.visibilityState === "hidden");

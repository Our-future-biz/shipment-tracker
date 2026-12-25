// Which notices of the noticeboard pop up, and which of the pop-ups shown have had their day.

interface BellNotice {
  id: string;
  unread: boolean;
  createdAt: string;
  /** When it was posted, or when an edit asked everyone to read it again */
  announcedAt: string;
}

/** More new notices than this at once: the newest pop up, and a line says how many more the bell holds. */
const POPUPS_AT_ONCE = 5;

// The web is deployed on its own: a server that does not say yet when a notice was announced has only its posting.
const announcedAt = (n: BellNotice): string => (n.announcedAt as string | undefined) ?? n.createdAt;

/** One pop-up for each notice and each time it was announced, whatever its text. */
export const noticePopupKey = (n: BellNotice): string => `notice:${n.id}:${announcedAt(n)}`;

/**
 * The notices to pop up now, oldest first (the last one shown lies on top), `more` further ones left to the bell,
 * and what to remember: when each notice met so far was announced. The first answer (`seen` null) is the backlog
 * found on load: remembered, not announced. `again`: met before, and everyone was asked to read it anew.
 */
export function newNotices<T extends BellNotice>(seen: ReadonlyMap<string, string> | null, list: readonly T[]) {
  const fresh = seen ? list.filter((n) => n.unread && seen.get(n.id) !== announcedAt(n)) : [];
  fresh.sort((a, b) => Date.parse(announcedAt(a)) - Date.parse(announcedAt(b)));
  return {
    seen: new Map([...(seen ?? []), ...list.map((n) => [n.id, announcedAt(n)] as const)]),
    popups: fresh.slice(-POPUPS_AT_ONCE).map((notice) => ({ notice, again: !!seen?.has(notice.id) })),
    more: Math.max(0, fresh.length - POPUPS_AT_ONCE),
  };
}

/** Of the pop-ups shown (`keys`), those whose notice was deleted, left the reader's list, was read or announced anew. */
export function endedNoticePopups(keys: Iterable<string>, list: readonly BellNotice[]): string[] {
  const waiting = new Set(list.filter((n) => n.unread).map(noticePopupKey));
  return [...keys].filter((key) => !waiting.has(key));
}

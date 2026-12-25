import { describe, expect, it } from "vitest";
import { endedNoticePopups, newNotices, noticePopupKey } from "./bellNotices";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 10, minute)).toISOString();
const notice = (id: string, minute: number, over: { unread?: boolean; announcedAt?: string } = {}) => ({
  id,
  unread: true,
  createdAt: at(minute),
  announcedAt: at(minute),
  ...over,
});
const ids = (r: ReturnType<typeof newNotices>) => r.popups.map((p) => p.notice.id);

describe("newNotices", () => {
  it("remembers the backlog found on load without announcing it, then announces each new one once", () => {
    const load = newNotices(null, [notice("a", 0)]);
    expect(load.popups).toEqual([]);
    const next = newNotices(load.seen, [notice("b", 1), notice("a", 0)]);
    expect(next.popups).toEqual([{ notice: notice("b", 1), again: false }]);
    expect(newNotices(next.seen, [notice("b", 1), notice("a", 0)]).popups).toEqual([]);
  });

  it("announces a notice again when everyone is asked to read it again, and not when it is only read", () => {
    const { seen } = newNotices(null, [notice("a", 0)]);
    expect(newNotices(seen, [notice("a", 0, { unread: false })]).popups).toEqual([]);
    const asked = notice("a", 0, { announcedAt: at(9) });
    expect(newNotices(seen, [asked]).popups).toEqual([{ notice: asked, again: true }]);
  });

  it("does not announce a notice again that left the list and came back", () => {
    const { seen } = newNotices(null, [notice("a", 0)]);
    expect(newNotices(newNotices(seen, []).seen, [notice("a", 0)]).popups).toEqual([]);
  });

  it("of more than five pops up the newest, the last on top, and counts the rest", () => {
    const list = [7, 6, 5, 4, 3, 2, 1].map((n) => notice(`n${n}`, n));
    const r = newNotices(new Map(), list);
    expect(ids(r)).toEqual(["n3", "n4", "n5", "n6", "n7"]);
    expect(r.more).toBe(2);
    expect(r.seen.size).toBe(7);
  });

  it("goes by the posting while the server does not say when a notice was announced", () => {
    const old = (id: string, minute: number) => ({ ...notice(id, minute), announcedAt: undefined as unknown as string });
    const { seen } = newNotices(null, [old("a", 0)]);
    expect(ids(newNotices(seen, [old("c", 2), old("b", 1), old("a", 0)]))).toEqual(["b", "c"]);
    expect(newNotices(seen, [notice("a", 0)]).popups).toEqual([]);
  });
});

describe("the pop-ups", () => {
  it("have a key of their own for each notice, whatever it says", () => {
    expect(noticePopupKey(notice("a", 0))).not.toBe(noticePopupKey(notice("b", 0)));
  });

  it("end when the notice is gone, read, or announced anew", () => {
    const shown = ["a", "b", "c", "d"].map((id) => noticePopupKey(notice(id, 0)));
    const list = [notice("a", 0), notice("b", 0, { unread: false }), notice("c", 0, { announcedAt: at(5) })];
    expect(endedNoticePopups(shown, list)).toEqual([shown[1], shown[2], shown[3]]);
  });
});

import { useAuth } from "@/lib/auth/AuthContext";
import { formatNoticeTime } from "@/lib/date";
import type { Announcement } from "@/hooks/useNoticeboard";
import { SEVERITIES } from "../_lib/boards";
import { readState, type ReadState } from "../_lib/readState";

const READ_WORD: Record<ReadState, string> = { yours: "Yours", unread: "Unread", read: "Read", other: "—" };
const CELL = "border-b border-slate-300 py-1.5 pr-3 text-left align-top [overflow-wrap:anywhere]";

interface NoticePrintListProps {
  title: string;
  posts: Announcement[];
}

/**
 * The board on paper: every notice the search and filters find, not only the page open, in a plain table as wide as
 * the sheet. The one on the screen scrolls sideways and keeps its titles apart from its rows, so it prints cut off.
 */
export function NoticePrintList({ title, posts }: NoticePrintListProps) {
  const { user } = useAuth();
  return (
    <section className="hidden print:block">
      <h2 className="mt-0 mb-2 text-[14px] font-semibold text-slate-900">{title}</h2>
      <table className="w-full table-fixed border-collapse text-[11px] text-slate-900">
        <thead>
          <tr>
            <th className={`${CELL} w-[10%]`}>Status</th>
            <th className={`${CELL} w-[20%]`}>For</th>
            <th className={CELL}>Title</th>
            <th className={`${CELL} w-[16%]`}>Posted by</th>
            <th className={`${CELL} w-[14%]`}>Date</th>
            <th className={`${CELL} w-[9%]`}>Read</th>
          </tr>
        </thead>
        <tbody>
          {posts.map((p) => (
            <tr key={p.id} className="break-inside-avoid">
              <td className={CELL}>{SEVERITIES.find((s) => s.value === p.severity)?.label ?? p.severity}</td>
              <td className={CELL}>{p.target}</td>
              <td className={`${CELL} font-semibold`}>{p.title}</td>
              <td className={CELL}>{p.authorName}</td>
              <td className={CELL}>{formatNoticeTime(p.createdAt)}</td>
              <td className={CELL}>{READ_WORD[readState(p, user?.id)]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

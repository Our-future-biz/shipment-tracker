"use client";

import Link from "next/link";
import { Button, Spin } from "antd";
import { HistoryOutlined } from "@ant-design/icons";
import type { JobMode } from "@/lib/jobMode";
import { HandoverNoteCard } from "@/components/HandoverNoteCard";
import { useMasterJobHistory, type MasterJobDetail, type MasterJobItem } from "@/hooks/useMasterJobs";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { apiErrorMessage } from "@/lib/api";
import { CARD, CARD_BAR, CARD_ICON, CARD_TITLE, EMPTY, HINT, LINK, TD, TH } from "@/styles/ui";
import { historyRows } from "../_lib/historyRows";
import { masterJobNamesOf } from "../_lib/masterJobWords";

/** A value, cut after three lines, the whole of it in its title. */
function Value({ text }: { text: string }) {
  return text ? (
    <span className="line-clamp-3 whitespace-pre-line break-words text-slate-900" title={text}>
      {text}
    </span>
  ) : (
    <span className={EMPTY}>—</span>
  );
}

type History = ReturnType<typeof useMasterJobHistory>;

function HistoryCard({ history, names }: { history: History; names: JobMode }) {
  const { pages, isLoading, isError, error, refetch, hasOlder, loadOlder, loadingOlder } = history;
  const rows = historyRows(pages, names, usePeopleNames());
  return (
    <section className={`${CARD} min-w-0 overflow-hidden`}>
      <div className={CARD_BAR}>
        <span className={`${CARD_ICON} shrink-0`}>
          <HistoryOutlined />
        </span>
        <h3 className={`${CARD_TITLE} min-w-0`}>History</h3>
        <span className={`${HINT} ml-auto`}>
          Fields, shipments and containers{pages[0]?.costsShown ? ", and costs (managers only)" : ""}, newest first · Prague time
        </span>
      </div>
      {isLoading ? (
        <div className="flex justify-center py-10">
          <Spin />
        </div>
      ) : isError && rows.length === 0 ? (
        <div className={`px-4 py-8 text-center ${HINT}`}>
          Could not load the history - {apiErrorMessage(error)}.{" "}
          <Button size="small" onClick={() => refetch()}>
            Retry
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className={`px-4 py-8 text-center ${HINT}`}>No change is recorded yet. Changes made before the history was introduced are not in it.</div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] table-fixed border-collapse">
              <thead>
                <tr>
                  <th className={`${TH} w-[140px]`}>When</th>
                  <th className={`${TH} w-[240px]`}>What</th>
                  <th className={TH}>Was</th>
                  <th className={TH}>Became</th>
                  <th className={`${TH} w-[180px]`}>Who</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 align-top">
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>{r.when}</td>
                    <td className={TD}>
                      <span className="break-words text-slate-900">{r.label}</span>
                      {r.cut && <span className={`${HINT} block`}>A value is too long to show whole</span>}
                    </td>
                    <td className={TD}>
                      <Value text={r.from} />
                    </td>
                    <td className={TD}>
                      <Value text={r.to} />
                    </td>
                    <td className={TD}>
                      <span className="block truncate text-slate-900" title={r.email || r.who}>
                        {r.who}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100">
            <span className={isError ? "text-[12px] text-red-600" : HINT}>
              {isError
                ? `Could not load the older changes - ${apiErrorMessage(error)}`
                : `${rows.length} ${rows.length === 1 ? "change" : "changes"}${hasOlder ? " so far" : ", all there are"}`}
            </span>
            {hasOlder && (
              <Button size="small" loading={loadingOlder} onClick={() => loadOlder()}>
                Load older
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

interface MasterJobHistoryTabProps {
  masterJob: MasterJobItem;
  note: MasterJobDetail["handoverNote"] | null;
  savingNote: boolean;
  onSaveNote: (request: { note: string; expected: string }) => Promise<unknown>;
}

/** The hand-over note, and everything that changed on the master job. */
export function MasterJobHistoryTab({ masterJob: mj, note, savingNote, onSaveNote }: MasterJobHistoryTabProps) {
  const history = useMasterJobHistory(mj.id);
  return (
    <div className="flex flex-col gap-4">
      {note && (
        <HandoverNoteCard
          note={note}
          placeholder="What whoever takes this master job over needs to know: who was promised what, what is still open."
          readOnly={!!note.locked}
          saving={savingNote}
          onSave={onSaveNote}
        >
          {note.locked && <p className="m-0 mb-3 text-[13px] text-amber-700">{note.locked}.</p>}
          {note.ofSailing && (
            <p className={`${HINT} m-0 mb-3`}>
              This is the note of the Co-Loading sailing
              {mj.sailing && (
                <>
                  {" "}
                  <Link href={`/co-loading/${mj.sailing.serviceId}/sailings/${mj.sailing.id}`} className={LINK}>
                    {mj.sailing.name}
                  </Link>
                </>
              )}
              : written here or there, it is one note.
              {note.ownNote && <span className="mt-1 block whitespace-pre-wrap">Written here before it was on the sailing: {note.ownNote}</span>}
            </p>
          )}
        </HandoverNoteCard>
      )}
      <HistoryCard history={history} names={masterJobNamesOf(mj)} />
    </div>
  );
}

/** In the place of a master job that is not there: a deleted one's history is what is left of it. */
export function DeletedMasterJob({ id }: { id: string }) {
  const history = useMasterJobHistory(id);
  const deleted = history.pages[0]?.deleted ? history.pages[0] : null;
  const mczNumber = deleted?.mczNumber;
  if (history.isLoading)
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  if (!mczNumber && history.isError && !history.notFound)
    return (
      <div className="p-10 text-center text-slate-500" role="alert">
        There is no such master job now, and whether it was deleted could not be read - {apiErrorMessage(history.error)}.{" "}
        <Button size="small" onClick={() => void history.refetch()}>
          Retry
        </Button>
      </div>
    );
  if (!deleted) return <div className="p-10 text-center text-slate-500">Master job not found.</div>;
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-[13px] text-slate-700">{mczNumber} was deleted. Its history is kept.</p>
      <HistoryCard history={history} names={deleted} />
    </div>
  );
}

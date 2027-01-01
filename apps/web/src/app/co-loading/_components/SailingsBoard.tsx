"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useBoardProfits, useCoLoadingBoard } from "@/hooks/useCoLoadingServices";
import { businessToday, formatDate } from "@/lib/date";
import { BTN, CARD, EMPTY_STATE, HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { apiErrorMessage } from "@/lib/api";
import { PillTabs } from "@/components/SectionCard";
import { byCutoff, freeWords } from "../_lib/attention";
import { containersWords } from "../_lib/boxUtilization";
import { BELOW_FLOOR_TITLE, belowFloorMark, profitGlance } from "../_lib/earnings";
import { arrivalWords, notInHubHref, sailingHref, sailingTitle } from "../_lib/sailings";
import { checklistCount } from "../_lib/inTheBox";
import { BOARD_FILTERS, boardRows, cancelledShown, scopedBoard, type BoardDirection, type BoardShow } from "../_lib/today";
import { sameLaneWords } from "../_lib/services";
import { AttentionChips } from "./AttentionChips";
import { CancelledTable } from "./CancelledSailings";
import { ReadAt } from "./ReadAt";
import { RefreshFailed } from "./ReadFailed";
import { CutoffCell } from "./CutoffCell";
import { SailingStagePill } from "./SailingStageControl";
import { BoxFillChip } from "./BoxFillChip";

// The board of all services (Council Outlay 14, A6): every open service's sailings still to come in
// one table, by cut-off, each with the room left in its box and what needs a look - the morning's
// "what closes this week?" and sales' "can I still take 8 cbm?" without opening a service. Above it,
// the services that have shipments waiting or no sailing ahead. For everyone, without money; managers
// and admins also see each sailing's profit (D8).
// It is narrowed by the Today strip's counts and its own filters (Council Outlay 19, K4 and K8): `show`, `direction` and `mineOf`,
// the services that person coordinates. Each list then holds only its own matches, and one with none is left out.
interface SailingsBoardProps {
  isManager: boolean;
  show: BoardShow | null;
  direction: BoardDirection | null;
  mineOf: string | null;
  onNarrow: (to: { show: BoardShow | null; direction: BoardDirection | null }) => void;
}
export function SailingsBoard({ isManager, show, direction, mineOf, onNarrow }: SailingsBoardProps) {
  const { board, isLoading, error, refreshFailed, refetch, readAt } = useCoLoadingBoard();
  const { profits, isLoading: profitsLoading } = useBoardProfits(isManager);
  const router = useRouter();
  const today = businessToday();

  if (isLoading) return <p className={`${HINT} m-0`}>Loading the sailings…</p>;
  if (!board)
    return (
      <p className={`${HINT} m-0 flex flex-wrap items-center gap-2`} role="alert">
        Could not load the sailings{error ? ` - ${apiErrorMessage(error)}` : ""}.
        <button type="button" className={BTN} onClick={() => void refetch()}>
          Try again
        </button>
      </p>
    );

  // Managers also hear of a box with no costs close to its departure; nobody else learns whether costs are set.
  const scoped = scopedBoard(board, { direction, mineOf });
  const cancelled = cancelledShown(scoped, show);
  const shown = boardRows(scoped, show, today, (id) => (isManager ? profits.get(id)?.boxCostsSet : undefined));
  const sailings = byCutoff(shown.sailings);
  const services = shown.services.map((s) => ({ ...s, clash: sameLaneWords(s, isManager) }));
  const narrowed = show !== null || direction !== null || mineOf !== null;
  const nothing = show !== null && sailings.length + shown.onTheWater.length + services.length + cancelled.length === 0;
  const directionTabs = [
    { key: "both", label: "Import and export" },
    { key: "import", label: "Import" },
    { key: "export", label: "Export" },
  ] as const;

  return (
    <div className="flex flex-col gap-4">
      {refreshFailed && <RefreshFailed boxed what="list of sailings to come" onRetry={refetch} />}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <PillTabs
          tabs={[{ key: "all" as const, label: "All" }, ...BOARD_FILTERS]}
          // A count of the strip picked above is none of these: nothing is pressed here then.
          active={show ?? "all"}
          onChange={(key) => onNarrow({ show: key === "all" || key === show ? null : key, direction })}
        />
        <PillTabs tabs={directionTabs} active={direction ?? "both"} onChange={(key) => onNarrow({ show, direction: key === "both" ? null : key })} />
        <span className="ml-auto">
          <ReadAt at={readAt} />
        </span>
      </div>
      {nothing && (
        <p className={`${CARD} ${EMPTY_STATE} m-0 !py-6`} role="status">
          Nothing here to look at.{" "}
          <button type="button" className={`${LINK} cursor-pointer border-0 bg-transparent p-0 font-semibold`} onClick={() => onNarrow({ show: null, direction })}>
            Show all
          </button>
        </p>
      )}
      {services.length > 0 && (
        <section className={`${CARD} px-4 py-3`} aria-label="Services that need a look">
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {services.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <Link href={`/co-loading/${s.id}`} className={`${LINK} font-semibold`}>
                  {s.name}
                </Link>
                <AttentionChips flags={s.flags} />
                {/* Two open services of one lane count the same waiting shipments (Test Council S1-13). */}
                {s.clash && <span className="text-[12px] font-medium text-red-600">{s.clash}</span>}
                {s.older && <span className="text-[12px] text-red-600">{s.older}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(show === null || sailings.length > 0) && (
      <section className={`${CARD} px-4 py-3`} aria-label="Sailings to come">
        {sailings.length === 0 ? (
          <p className={`${EMPTY_STATE} m-0 !py-4`}>{narrowed ? "No sailing of these services is still to come." : "No sailing is still to come. Create the next one on its service's page."}</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Service</th>
                  <th className={TH}>Sailing</th>
                  <th className={TH}>Cut-off</th>
                  <th className={TH}>Departure</th>
                  <th className={TH}>Box utilization</th>
                  <th className={`${TH} hidden md:table-cell`}>Room left</th>
                  <th className={`${TH} !text-right`}>Shipments</th>
                  <th className={TH}>Needs a look</th>
                  {isManager && <th className={`${TH} !text-right`}>Profit</th>}
                </tr>
              </thead>
              <tbody>
                {sailings.map((s) => {
                  const profit = profits.get(s.id);
                  const glance = isManager && !profitsLoading ? profitGlance(profit) : null;
                  return (
                    // A sailing opens its own page: by its name (a link, so it also opens in a new tab) or anywhere on its row.
                    <tr key={s.id} onClick={() => router.push(sailingHref(s))} className="cursor-pointer hover:bg-slate-50">
                      <td className={TD}>{s.serviceLabel}</td>
                      <td className={TD}>
                        <Link href={sailingHref(s)} onClick={(e) => e.stopPropagation()} className={`${LINK} ${REF} font-semibold`}>
                          {sailingTitle(s)}
                        </Link>{" "}
                        <SailingStagePill sailing={s} />
                        <BoxLine sailing={s} />
                      </td>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>
                        <CutoffCell sailing={s} today={today} />
                      </td>
                      <td className={`${TD} whitespace-nowrap tabular-nums`}>
                        {formatDate(s.departureDate) || "—"}
                        {arrivalWords(s, formatDate) && <span className="block text-[11px] text-slate-500">{arrivalWords(s, formatDate)}</span>}
                      </td>
                      <td className={TD}>{s.fill ? <BoxFillChip fill={s.fill} /> : "—"}</td>
                      <td className={`${TD} hidden md:table-cell whitespace-nowrap tabular-nums ${(s.free.cbm ?? 0) < 0 || (s.free.kg ?? 0) < 0 ? "font-semibold !text-red-600" : ""}`}>{freeWords(s.free)}</td>
                      <td className={`${TD} text-right tabular-nums`}>{s.fill ? s.fill.shipments : "—"}</td>
                      <td className={TD}>
                        <AttentionChips flags={s.flags} quiet="In order" onMissing={() => router.push(notInHubHref(s))} />
                      </td>
                      {isManager && (
                        <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>
                          {!glance ? (
                            "…"
                          ) : profit && profit.moneyKnown && !profit.boxCostsSet ? (
                            <span className="text-slate-400" title="No box costs yet: the profit shows once they are set on the sailing's Earnings tab.">
                              —
                            </span>
                          ) : (
                            <span className="inline-flex flex-col items-end leading-tight">
                              <span className={glance.tone === "red" ? "font-semibold text-red-600" : glance.tone === "amber" ? "text-amber-700" : glance.tone === "slate" ? "text-slate-500" : "font-semibold"}>{glance.main}</span>
                              {glance.note && <span className="text-[11px] text-slate-500">{glance.note}</span>}
                              {belowFloorMark(profit) && <span className="text-[11px] font-medium text-amber-700" title={BELOW_FLOOR_TITLE}>{belowFloorMark(profit)}</span>}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      {/* The boxes on the water (Owl Council 2, L6): left and not yet devanned - where most of an import box's work is. An export box leaves it at Arrived (Test Council S1-Q3). */}
      {(show === null || shown.onTheWater.length > 0) && (
      <section className={`${CARD} px-4 py-3`} aria-label="Sailings on the water, not yet devanned">
        <h3 className="m-0 mb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">On the water, not devanned ({shown.onTheWater.length})</h3>
        {shown.onTheWater.length === 0 ? (
          <p className={`${EMPTY_STATE} m-0 !py-3`}>No box is on the water.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH}>Service</th>
                  <th className={TH}>Sailing</th>
                  <th className={TH}>Departure</th>
                  <th className={`${TH} !text-right`}>Shipments</th>
                  <th className={TH}>Needs a look</th>
                </tr>
              </thead>
              <tbody>
                {shown.onTheWater.map((s) => (
                  <tr key={s.id} onClick={() => router.push(sailingHref(s))} className="cursor-pointer hover:bg-slate-50">
                    <td className={TD}>{s.serviceLabel}</td>
                    <td className={TD}>
                      <Link href={sailingHref(s)} onClick={(e) => e.stopPropagation()} className={`${LINK} ${REF} font-semibold`}>
                        {sailingTitle(s)}
                      </Link>{" "}
                      <SailingStagePill sailing={s} />
                      <BoxLine sailing={s} />
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>
                      {formatDate(s.departureDate) || "—"}
                      {arrivalWords(s, formatDate) && <span className="block text-[11px] text-slate-500">{arrivalWords(s, formatDate)}</span>}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{s.fill ? s.fill.shipments : "—"}</td>
                    <td className={TD}>
                      <AttentionChips flags={s.flags} quiet="In order" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
      {/* Cancelled, with customers still to tell or something to put right by hand (Council Outlay 19, K14): off the board once that is done. */}
      {cancelled.length > 0 && (
        <section className={`${CARD} px-4 py-3`} aria-label="Cancelled sailings with something still to do">
          <h3 className="m-0 mb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-600">Cancelled, still to do ({cancelled.length})</h3>
          <CancelledTable rows={cancelled} serviceOf={(id) => board.services.find((s) => s.id === id)?.name ?? ""} />
        </section>
      )}
      <p className={`${HINT} m-0`}>
        Every open service&apos;s sailings that have not left yet, by cut-off. A sailing stays on the board until it is set to Departed. One whose departure date (or, without one, its cut-off) has passed in the last 60 days is marked in red: move its date if the vessel slipped, or set its stage; older ones are counted above, by service. Below them, the boxes that have left and are not devanned yet, each with its arrival worked out from the day it left: set a sailing to Devanned and it leaves the board - an export box, unpacked abroad, once it has Arrived.
      </p>
    </div>
  );
}

/** Under a sailing's name: its containers, and how far its checklist is (Council Outlay 19, K11). */
function BoxLine({ sailing }: { sailing: Parameters<typeof containersWords>[0] & { checklist?: { done: number; of: number } } }) {
  const checklist = checklistCount(sailing.checklist);
  return (
    <span className="block text-[11px] text-slate-500">
      <span className="block whitespace-nowrap">{containersWords(sailing)}</span>
      {checklist && <span className="block whitespace-nowrap">Checklist {checklist}</span>}
    </span>
  );
}

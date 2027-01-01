"use client";

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Tooltip } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { LoadFailed } from "@/components/LoadFailed";
import { useCoLoadingSailings, useSailingProfits } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, BTN_PRIMARY, CARD, EMPTY_STATE, HEADING, LINK, REF, TD, TH } from "@/styles/ui";
import { onTheWater, sailingAttention, waterAttention } from "../_lib/attention";
import { containersWords } from "../_lib/boxUtilization";
import { BELOW_FLOOR_TITLE, belowFloorMark, profitGlance } from "../_lib/earnings";
import { CutoffCell } from "./CutoffCell";
import { SailingStagePill } from "./SailingStageControl";
import { arrivalWords, nextSailingStart, sailingDeparted, sailingHref, stageBehind } from "../_lib/sailings";
import { LEFT_SHOWN, OLDER_STEP, olderWords, sailingGroups } from "../_lib/servicePage";
import { canManageServices } from "../_lib/services";
import { AttentionChips } from "./AttentionChips";
import { BoxFillChip } from "./BoxFillChip";
import { CreateSailingModal } from "./CreateSailingModal";
import { CreateSeveralModal } from "./CreateSeveralModal";
import { RefreshFailed } from "./ReadFailed";

const MORE = `${LINK} cursor-pointer border-0 bg-transparent p-0 text-[12px]`;

/** A sailing's profit in the list: the figure, with its margin and any remark underneath. */
function ProfitCell({ profit }: { profit: Parameters<typeof profitGlance>[0] }) {
  const glance = profitGlance(profit);
  // No box costs yet: a quiet dash with the words to hover, so a new service's list is not a column of the same sentence.
  if (profit && profit.moneyKnown && !profit.boxCostsSet)
    return (
      <span className="text-slate-400" title="No box costs yet: the profit shows once they are set on the sailing's Earnings tab.">
        —
      </span>
    );
  return (
    <span className="inline-flex flex-col items-end leading-tight">
      <span className={glance.tone === "red" ? "font-semibold text-red-600" : glance.tone === "amber" ? "text-amber-700" : glance.tone === "slate" ? "text-slate-500" : "font-semibold"}>{glance.main}</span>
      {/* A long remark wraps: on one line it pushed the table past the page. */}
      {glance.note && <span className="max-w-[150px] whitespace-normal text-[11px] text-slate-500">{glance.note}</span>}
      {belowFloorMark(profit) && <span className="text-[11px] font-medium text-amber-700" title={BELOW_FLOOR_TITLE}>{belowFloorMark(profit)}</span>}
    </span>
  );
}

// A Co-Loading service's sailings over its shipments: those past their date and still not set to Departed,
// those still to come by departure, the soonest first, then those on the water and the last ones that are done; the older
// ones are read when they are asked for (Council Outlay 19, T1). "Create new
// sailing" on the right, above the grid's Export. A closed service takes no new sailing until it is reopened.
export function CoLoadingSailings({ serviceId, closed, frequency }: { serviceId: string; closed: boolean; /** weekly | bi_weekly | ad_hoc: how far the next sailing is moved on */ frequency: string }) {
  // How many of the sailings that are done are read: none given, the last eight.
  const [left, setLeft] = useState<number>();
  const { sailings, isLoading, isLoadingError, refreshFailed, error, refetch, create, createSeveral, older, isReadingMore } = useCoLoadingSailings(serviceId, left);
  // Managers and admins see each sailing's profit (Council Outlay 13, D19); nobody else asks for it.
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const { profits, isLoading: profitsLoading } = useSailingProfits(serviceId, isManager, left);
  const message = useMessages();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [several, setSeveral] = useState(false);
  const today = businessToday();
  // One past its departure date that nobody set to Departed, and one that left with a booking of the agent still to
  // answer, stand first: they need a look.
  const { ahead, water, done } = sailingGroups(sailings, today);
  const groups = [
    { key: "ahead", title: "", rows: ahead },
    { key: "water", title: "On the water", rows: water },
    { key: "done", title: "Done", rows: done },
  ].filter((g) => g.rows.length > 0);

  const button = (
    <button
      type="button"
      onClick={() => {
        setCreating(true);
        // A colleague may have made the next one meanwhile: the dialog starts after it, and warns of one made twice.
        void refetch();
      }}
      disabled={closed}
      className={`${BTN_PRIMARY} disabled:opacity-50 disabled:cursor-not-allowed`}
    >
      <PlusOutlined />
      Create new sailing
    </button>
  );

  let empty: ReactNode = null;
  if (isLoading) empty = "Loading sailings…";
  else if (isLoadingError) empty = <LoadFailed what="the sailings" error={apiErrorMessage(error)} onRetry={() => void refetch()} />;
  else if (sailings.length === 0)
    empty = closed
      ? "No sailings."
      : "No sailings yet - create the first one with Create new sailing.";

  return (
    <section className={`${CARD} px-4 py-3`} aria-label="Sailings">
      <div className="flex items-center justify-between gap-3">
        <h2 className={HEADING}>Sailings</h2>
        {closed ? (
          <Tooltip title="The service is closed: it takes no new sailing until it is reopened.">
            {/* A disabled button takes no hover: the span around it shows the reason. */}
            <span className="inline-flex">{button}</span>
          </Tooltip>
        ) : (
          <span className="flex flex-wrap justify-end gap-2">
            {/* From the last sailing on, so there is nothing to start from on a service with none. */}
            {sailings.length > 0 && (
              <button
                type="button"
                className={BTN}
                onClick={() => {
                  setSeveral(true);
                  void refetch();
                }}
              >
                Create several
              </button>
            )}
            {button}
          </span>
        )}
      </div>
      {refreshFailed && (
        <div className="mt-2">
          <RefreshFailed boxed what="list of sailings" onRetry={refetch} />
        </div>
      )}
      {empty ? (
        <p className={`${EMPTY_STATE} m-0 !py-4`}>{empty}</p>
      ) : (
        <div className="relative mt-2 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Vessel</th>
                <th className={TH}>Voyage</th>
                <th className={`${TH} hidden md:table-cell`}>Port of Loading</th>
                <th className={`${TH} hidden md:table-cell`}>Port of Discharge</th>
                <th className={`${TH} hidden md:table-cell`}>HUB</th>
                <th className={`${TH} hidden md:table-cell`}>Container Type</th>
                <th className={TH}>Box utilization</th>
                <th className={`${TH} !text-right`}>Shipments</th>
                <th className={TH}>Cut-off</th>
                <th className={TH}>Departure</th>
                {isManager && <th className={`${TH} !text-right`}>Profit</th>}
                <th className={`${TH} hidden md:table-cell`}>Created</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <Fragment key={g.key}>
                {g.title && (
                  <tr>
                    <th colSpan={12} scope="rowgroup" className={`${TH} !pt-4 text-left`}>
                      {g.title} ({g.rows.length}{g.key === "done" && older > 0 ? ` of ${g.rows.length + older}` : ""})
                    </th>
                  </tr>
                )}
                {g.rows.map((s) => {
                const left = sailingDeparted(s, today) && !stageBehind(s, today);
                return (
                // A sailing opens its own page: by its vessel (a link, so it also opens in a new tab) or anywhere on its row.
                <tr
                  key={s.id}
                  onClick={() => router.push(sailingHref(s))}
                  className={`cursor-pointer hover:bg-slate-50 ${left ? "text-slate-500 [&_td]:!text-slate-500" : ""}`}
                >
                  <td className={TD}>
                    <Link
                      href={sailingHref(s)}
                      onClick={(e) => e.stopPropagation()}
                      className={`${LINK} ${REF} font-semibold`}
                    >
                      {s.vessel}
                    </Link>{" "}
                    <SailingStagePill sailing={s} />
                    {/* Left behind and still on it, as the board says it (COL-1022). */}
                    {onTheWater(s) ? <AttentionChips flags={waterAttention(s, today)} /> : <AttentionChips flags={sailingAttention(s, today).filter((f) => ["put-right", "container-over", "rest", "overdue"].includes(f.key))} />}
                    {/* A box still open past its dates, as the board says it (Council Outlay 18, H8). */}
                    {stageBehind(s, today) && <AttentionChips flags={sailingAttention(s, today).filter((f) => f.key === "stage")} />}
                    {!!s.agentBookings && (
                      <Link href={`${sailingHref(s)}?tab=box`} onClick={(e) => e.stopPropagation()} className={`${LINK} block w-fit text-[12px] font-semibold`}>
                        {s.agentBookings === 1 ? "1 agent booking waits" : `${s.agentBookings} agent bookings wait`}
                      </Link>
                    )}
                  </td>
                  <td className={TD}>{s.voyage || "—"}</td>
                  {/* On a phone the ports, the box type and who made it are left to the sailing's own page (Council Outlay 19, T3). */}
                  <td className={`${TD} hidden md:table-cell`}>{s.pol}</td>
                  <td className={`${TD} hidden md:table-cell`}>{s.pod}</td>
                  <td className={`${TD} hidden md:table-cell`}>{s.hub}</td>
                  <td className={`${TD} hidden md:table-cell`}>{containersWords(s)}</td>
                  <td className={TD}>{s.fill ? <BoxFillChip fill={s.fill} /> : "—"}</td>
                  <td className={`${TD} text-right tabular-nums`}>{s.fill ? s.fill.shipments : "—"}</td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    <CutoffCell sailing={s} today={today} gone={left} />
                  </td>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>
                    {formatDate(s.departureDate) || "—"}
                    {left && <span className="ml-1.5 text-[11px] font-medium">left</span>}
                    {/* The arrival from the service's transit days (Owl Council 2, S7). */}
                    {arrivalWords(s, formatDate) && <span className="block min-w-[150px] whitespace-normal text-[11px] text-slate-500">{arrivalWords(s, formatDate)}</span>}
                  </td>
                  {isManager && <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>{profitsLoading ? "…" : <ProfitCell profit={profits.get(s.id)} />}</td>}
                  <td className={`${TD} hidden md:table-cell whitespace-nowrap !text-slate-500`}>
                    {formatDate(businessDayOf(s.createdAt))}
                    {/* Who, under the day: beside it the column ran off the table. */}
                    {s.createdByName && <span className="block max-w-[140px] truncate text-[11px]" title={s.createdByName}>{s.createdByName}</span>}
                  </td>
                </tr>
                );
                })}
                </Fragment>
              ))}
            </tbody>
          </table>
          {/* The older sailings stay in the app, a click away. */}
          {(older > 0 || left !== undefined) && (
            <div className="mt-2 flex gap-4">
              {older > 0 && (
                <button type="button" className={MORE} disabled={isReadingMore} onClick={() => setLeft((left ?? LEFT_SHOWN) + OLDER_STEP)}>
                  {isReadingMore ? "Reading older sailings…" : olderWords(older)}
                </button>
              )}
              {left !== undefined && (
                <button type="button" className={MORE} onClick={() => setLeft(undefined)}>
                  Show only the last {LEFT_SHOWN}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <CreateSailingModal
        open={creating}
        onClose={() => setCreating(false)}
        saving={create.isPending}
        start={nextSailingStart(sailings, frequency, today)}
        sailings={sailings}
        listState={isLoading ? "reading" : isLoadingError ? "failed" : null}
        onCreate={async (input) => {
          const { sailing } = await create.mutateAsync(input);
          message.success(
            `Sailing ${sailing.vessel}${sailing.voyage ? ` ${sailing.voyage}` : ""} created`,
          );
          return sailing;
        }}
      />
      <CreateSeveralModal
        open={several}
        onClose={() => setSeveral(false)}
        sailings={sailings}
        frequency={frequency}
        saving={createSeveral.isPending}
        onCreate={async (input) => {
          const { created, skipped } = await createSeveral.mutateAsync(input);
          const made = `${created.length} sailing${created.length === 1 ? "" : "s"} created`;
          if (skipped > 0) message.warning(`${made}; ${skipped} ${skipped === 1 ? "was" : "were"} there already and left as ${skipped === 1 ? "it is" : "they are"}`);
          else message.success(made);
        }}
      />
    </section>
  );
}

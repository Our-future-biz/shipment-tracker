"use client";

import { useState, type ReactNode } from "react";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Spin } from "antd";
import { BackLink } from "@/components/BackLink";
import { Pill } from "@/components/Pill";
import { useCoLoadingSailing, useCoLoadingService, useSailingEarnings, useSailingMasterJob, useSailingScreening, useSailingShipmentFacts, useSailingUtilization } from "@/hooks/useCoLoadingServices";
import { useTabTitle } from "@/hooks/useTabTitle";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { confirmLeave } from "@/lib/confirmLeave";
import { businessDayOf, businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, CARD, EMPTY, LABEL_TEXT, PAGE_TITLE, REF } from "@/styles/ui";
import { containersWords, fillOfBox } from "../_lib/boxUtilization";
import { checklistCount, tabLabel } from "../_lib/inTheBox";
import { cutoffText, arrivalWords, SAILING_TABS, quoteBackOf, sailingTabOf, sailingTabsFor, sailingTitle, stageHasLeft } from "../_lib/sailings";
import { canManageServices, closedLine, closedSailingWords } from "../_lib/services";
import { profitGlance, sailingProfitOf } from "../_lib/earnings";
import { sailingPageAttention } from "../_lib/attention";
import { mayCancel } from "../_lib/cancelSailing";
import { screeningForMarks } from "../_lib/screening";
import { afterSailingSaved } from "../_lib/shipmentFacts";
import { AttentionChips } from "./AttentionChips";
import { BoxFillChip } from "./BoxFillChip";
import { CancelledSailing } from "./CancelledSailing";
import { CancelSailingModal } from "./CancelSailingModal";
import { RestsComing } from "./RestsComing";
import { EditSailingModal } from "./EditSailingModal";
import { SailingLogTab } from "./SailingLogTab";
import { SailingCards } from "./SailingCards";
import { SailingMovedModal } from "./SailingMovedModal";
import { ReadAt } from "./ReadAt";
import { SailingStageOffer } from "./SailingStageOffer";
import { SailingStageControl } from "./SailingStageControl";
import { BoxUtilizationTab } from "./BoxUtilizationTab";
import { EarningsTab } from "./EarningsTab";
import { SailingShipmentsTab } from "./SailingShipmentsTab";

// One fact of the sailing, as the master job's summary card shows its own: the label over the value.
function Fact({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className={`${LABEL_TEXT} break-words`}>{label}</div>
      <div className="mt-0.5 min-h-[22px] flex items-center text-[13px] font-medium text-slate-900 min-w-0">
        {children}
      </div>
    </div>
  );
}

const text = (v: string | null | undefined) =>
  v ? (
    <span className="truncate" title={v}>
      {v}
    </span>
  ) : (
    <span className={EMPTY}>—</span>
  );

/**
 * A Co-Loading sailing's own page, opened from its service's Sailings list, in the master
 * job page's shape: a white header band with the way back, the sailing at a glance and the tab strip,
 * then the tab. Its tabs are Box utilization (how full its box is: BoxUtilizationTab), Linked shipments (the shipments in its box:
 * SailingShipmentsTab), Checklist and history (its checklist, hand-over note, history and customers to tell: SailingLogTab) and
 * Earnings (what its shipments earn: EarningsTab, for managers and admins only). The tab is kept in the address (?tab=), so a reload or a link keeps it.
 */
export function CoLoadingSailingPage() {
  const { sailingId } = useParams<{ serviceId: string; sailingId: string }>();
  const { sailing, isLoading, notFound, error, refetch, readAt } = useCoLoadingSailing(sailingId);
  const { service, isLoading: serviceLoading, error: serviceError, refetch: refetchService } = useCoLoadingService(sailing?.serviceId ?? "");
  // The browser tab: the sailing first, then its service, as several services sail in one week.
  useTabTitle(sailing ? [sailingTitle(sailing), service?.name].filter(Boolean).join(" · ") : undefined, "Co-Loading");
  // A cancelled sailing (Council Outlay 19, K14) has no box, no money and no Master Job to read any more: only its record.
  const cancelled = sailing?.cancellation ? { ...sailing, cancellation: sailing.cancellation } : null;
  const liveId = cancelled ? "" : (sailing?.id ?? "");
  // How full the box is stands in the header on every tab.
  const { box, isError: boxFailed, refetch: refetchBox } = useSailingUtilization(liveId);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const tab = sailingTabOf(searchParams.get("tab"), isManager);
  // The quote the sailing was opened from, for the way back to it.
  const fromQuote = quoteBackOf(searchParams);
  // Managers see the sailing's profit in the header on every tab (D19).
  const { earnings, isError: earningsFailed } = useSailingEarnings(liveId, isManager);
  // A failed read says so (profitGlance of nothing); while it is still being read, a dash.
  const profit = earnings ? profitGlance(sailingProfitOf(sailing?.id ?? "", earnings)) : earningsFailed ? profitGlance(null) : null;
  const message = useMessages();
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // The parties' sanctions screening (Owl Council 2, C9): a match or a party not screened is marked on every tab.
  const { screening, isError: screeningFailed } = useSailingScreening(liveId);
  // The carrier's ETA or the ATA once the sailing's Master Job carries one (Test Council S2-12): the arrival in the header.
  const sailingMasterJob = useSailingMasterJob(liveId);
  const { data: masterJob } = sailingMasterJob;
  // Its vessel or dates were edited: its Master Job and its shipments are read again and, where one differs now, asked about in one dialog (Council Outlay 19, K1).
  const [moved, setMoved] = useState(false);
  const { refetch: readFacts } = useSailingShipmentFacts(liveId, false);
  const askMoved = async () => {
    const [job, shipments] = await Promise.all([sailingMasterJob.refetch(), readFacts()]);
    const { ask, unread } = afterSailingSaved(job, { isError: shipments.isError, data: shipments.data?.data });
    if (ask) setMoved(true);
    if (unread.length > 0) message.warning(`The sailing is saved, but ${unread.join(" and ")} could not be read again - ${apiErrorMessage(job.isError ? job.error : shipments.error)}. The old vessel or dates may still be there: see Linked shipments.`);
  };
  const arrival = sailing && !cancelled ? arrivalWords(sailing, formatDate, masterJob?.masterJob) : "";
  // What needs a look on this sailing, on every tab (Council Outlay 14, A7): the sailing's read brings the board's own counts of
  // its customers not told and its short-shipped cargo (Owl Council 2, S2, L6). Managers also hear of a box with no costs close to departure.
  const flags =
    sailing && (box || boxFailed)
      ? sailingPageAttention(sailing, box, screeningForMarks(screening, screeningFailed), businessToday(), isManager && earnings ? sailingProfitOf(sailing.id, earnings).boxCostsSet : undefined)
      : [];
  const openTab = (key: string, inside?: string) => {
    // A hand-over note not saved yet is not dropped without asking.
    if ((key === tab && !inside) || (key !== tab && !confirmLeave())) return;
    const params = new URLSearchParams(searchParams.toString());
    // Which of the linked shipments are shown belongs to their tab only (Council Outlay 19, K8).
    params.delete("in");
    if (inside) params.set("in", inside);
    if (key === SAILING_TABS[0].key) params.delete("tab");
    else params.set("tab", key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="bg-slate-50 min-h-full">
      {/* ── Header ── */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-6 pt-3.5 pb-0">
        <div className="flex items-center justify-between gap-x-6 gap-y-2 flex-wrap min-h-8">
          {/* Back to the service the sailing is on, by its name once it is known; opened from a quote's
              Next sailings, first back to that quote. */}
          <span className="flex flex-wrap items-center gap-2">
            {fromQuote && (
              <>
                <BackLink href={`/sales/quote/${encodeURIComponent(fromQuote)}`}>Back to quote {fromQuote}</BackLink>
                <span className="text-slate-300" aria-hidden>
                  |
                </span>
              </>
            )}
            <BackLink href={sailing ? `/co-loading/${sailing.serviceId}` : "/co-loading"} arrow={!fromQuote}>
              {service?.name ?? "Co-Loading"}
            </BackLink>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            {/* Where the sailing stands, set by hand; read-only while the service is closed. */}
            {cancelled && <Pill tone="red">Cancelled</Pill>}
            {sailing && !cancelled && service && <SailingStageControl sailing={sailing} readOnly={!!service.closedAt} isManager={isManager} direction={service.direction} />}
            {/* How far its checklist is, on every tab (Council Outlay 19, K11). */}
            {!cancelled && checklistCount(sailing?.checklist) && (
              <button type="button" className={BTN} title="Open the checklist" onClick={() => openTab("log")}>
                Checklist {checklistCount(sailing?.checklist)}
              </button>
            )}
            {sailing && <ReadAt at={readAt} className="whitespace-nowrap" />}
            {/* All of the sailing: vessel, ports, containers and dates; not while the service is closed. */}
            {/* It will not sail: managers and admins, before it has left. */}
            {sailing && mayCancel(sailing, service, isManager) && (
              <button type="button" className={BTN} onClick={() => setCancelling(true)}>
                Cancel sailing
              </button>
            )}
            {sailing && !cancelled && service && !service.closedAt && (
              <button type="button" className={BTN} onClick={() => setEditing(true)}>
                Edit sailing
              </button>
            )}
          </span>
          {/* A removed sailing has no page: back to its service's list. */}
          {sailing && !cancelled && <CancelSailingModal open={cancelling} onClose={() => setCancelling(false)} sailing={sailing} box={box} />}
          {sailing && !cancelled && <EditSailingModal open={editing} onClose={() => setEditing(false)} sailing={sailing} isManager={isManager} masterJob={masterJob?.masterJob?.mczNumber} onRemoved={() => router.replace(`/co-loading/${sailing.serviceId}`)} onFactsSaved={() => void askMoved()} />}
          {sailing && !cancelled && <SailingMovedModal open={moved} onClose={() => setMoved(false)} sailingId={sailing.id} sailingName={sailingTitle(sailing)} sailingMasterJob={sailingMasterJob} />}
        </div>

        {sailing && (
          <>
            {/* The sailing at a glance - its vessel first - above the tabs, on every tab */}
            <div className={`${CARD} mt-3 px-5 pt-3 pb-2.5`}>
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-x-6 gap-y-3 xl:[&>*:nth-child(n+7)]:pt-1.5 xl:[&>*:nth-child(n+7)]:border-t xl:[&>*:nth-child(n+7)]:border-indigo-100">
                <Fact label="Sailing" className="col-span-full sm:col-span-1">
                  <h1 className={`${PAGE_TITLE} ${REF} truncate`} title={sailingTitle(sailing)}>
                    {sailing.vessel}
                  </h1>
                </Fact>
                <Fact label="Voyage">{text(sailing.voyage)}</Fact>
                <Fact label="Service">{text(service?.name)}</Fact>
                <Fact label="Service Name">{text(service?.serviceName)}</Fact>
                <Fact label="Container Type">{text(containersWords(sailing))}</Fact>
                <Fact label="Created">
                  {text(
                    [formatDate(businessDayOf(sailing.createdAt)), sailing.createdByName]
                      .filter(Boolean)
                      .join(" · "),
                  )}
                </Fact>
                <Fact label="Port of Loading">{text(sailing.pol)}</Fact>
                <Fact label="Port of Discharge">{text(sailing.pod)}</Fact>
                <Fact label="HUB">{text(sailing.hub)}</Fact>
                {!cancelled && <Fact label="Box utilization">{box ? <BoxFillChip fill={fillOfBox(box)} /> : text(null)}</Fact>}
                {/* One fact for the two dates, so a manager's Profit closes the second row instead of standing alone on a third. */}
                <Fact label="Cargo in by · Departure">
                  {/* The arrival under the dates: the Master Job's ATA or carrier's ETA, else worked out from the service's transit days (Owl Council 2, S7; Test Council S2-12). */}
                  <span className="flex min-w-0 flex-col">
                    {/* Two lines where one has no room: cut off, the departure was not to be read on a phone. */}
                    <span className="flex flex-wrap gap-x-1">
                      <span className="whitespace-nowrap">{cutoffText(sailing.cutoffDate, sailing.cutoffTime, formatDate) || "—"} ·</span>
                      <span className="whitespace-nowrap">{formatDate(sailing.departureDate) || "—"}</span>
                    </span>
                    {sailing.docsCutoffDate && <span className="text-[12px] font-normal text-slate-500">Documents by {cutoffText(sailing.docsCutoffDate, sailing.docsCutoffTime, formatDate)}</span>}
                    {arrival && <span className="truncate text-[12px] font-normal text-slate-500" title={arrival}>{arrival}</span>}
                  </span>
                </Fact>
                {isManager && !cancelled && (
                  <Fact label="Profit">
                    {profit ? (
                      <span
                        className={`truncate tabular-nums ${profit.tone === "red" ? "text-red-600" : profit.tone === "amber" ? "text-amber-700" : profit.tone === "slate" ? "font-normal text-slate-500" : ""}`}
                        title={[profit.main, profit.note].filter(Boolean).join(" · ")}
                      >
                        {profit.main}
                        {profit.note && <span className="font-normal text-slate-500"> · {profit.note}</span>}
                      </span>
                    ) : (
                      text(null)
                    )}
                  </Fact>
                )}
              </div>
            </div>

            {/* A closed service's sailing says so on every tab, with what can still be recorded on it. */}
            {service?.closedAt && !cancelled && (
              <p role="status" className="m-0 mt-2.5 text-[13px] text-slate-700">
                <span className="font-semibold">The service is closed:</span> {closedSailingWords(isManager)} {closedLine(service, formatDate)}.
              </p>
            )}

            {/* A stage others have reported already, set with one click (Council Outlay 19, K3). */}
            {sailing.stageOffered && !cancelled && service && !service.closedAt && <SailingStageOffer sailingId={sailing.id} offer={sailing.stageOffered} />}

            {flags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <span className={LABEL_TEXT}>Needs a look</span>
                <AttentionChips flags={flags} onMissing={() => openTab("shipments", "missing")} />
              </div>
            )}
            {!box && boxFailed && (
              <p role="alert" className="m-0 mt-2.5 text-[13px] text-amber-700">
                The box could not be read: how full it is, and whether cancelled or dangerous cargo is in it, is not known.{" "}
                <Button size="small" onClick={() => void refetchBox()}>
                  Try again
                </Button>
              </p>
            )}

            {/* Tabs, in the master job header's look */}
            {cancelled ? <div className="h-3.5" /> : <nav aria-label="Sailing sections" className="flex gap-0 mt-3.5 -mb-px overflow-x-auto">
              {sailingTabsFor(isManager).map((t) => {
                const selected = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-current={selected ? "page" : undefined}
                    onClick={() => openTab(t.key)}
                    className={`px-[9px] min-[1400px]:px-3.5 2xl:px-4 py-2.5 text-[13px] whitespace-nowrap cursor-pointer transition-colors bg-transparent border-0 border-b-2 ${
                      selected
                        ? "font-semibold text-indigo-600 border-indigo-600"
                        : "font-medium text-slate-500 border-transparent hover:text-slate-900"
                    }`}
                  >
                    {tabLabel(t, { shipments: box?.rows.length ?? null, checklist: sailing.checklist })}
                  </button>
                );
              })}
            </nav>}
          </>
        )}
        {!sailing && <div className="h-3.5" />}
      </div>

      {/* ── Tab content ── */}
      <div className="px-4 md:px-6 pt-4 pb-8">
        {cancelled ? (
          <CancelledSailing sailing={cancelled} isManager={isManager} />
        ) : sailing && tab === "shipments" ? (
          // Wait for the service: its Service Name says which shipments go in the box, and a closed
          // one takes nothing new.
          service ? (
            <div className="flex flex-col gap-4">
              <SailingCards sailingId={sailing.id} sailingName={sailingTitle(sailing)} closed={!!service.closedAt} />
              <RestsComing rests={box?.restsComing} serviceId={service.id} />
              <SailingShipmentsTab
              sailing={sailing}
              serviceLabel={service.name}
              serviceName={service.serviceName}
              serviceMode={service.mode}
              serviceDirection={service.direction}
              closed={!!service.closedAt}
            />
            </div>
          ) : serviceLoading ? (
            <div className="flex justify-center p-20">
              <Spin size="large" />
            </div>
          ) : (
            // Without the service nothing can be linked: said in the server's words, to try again, never a spinner that stays.
            <div className={`${CARD} flex flex-col items-center gap-3 px-5 py-8 text-center`} role="alert">
              <p className="m-0 text-[13px] text-slate-700">Could not load the sailing&apos;s service - {apiErrorMessage(serviceError)}.</p>
              <button type="button" className={BTN} onClick={() => void refetchService()}>
                Try again
              </button>
            </div>
          )
        ) : sailing && tab === "box" ? (
          <BoxUtilizationTab sailing={sailing} service={service ?? null} serviceClosed={!!service?.closedAt} onOpenShipments={() => openTab("shipments")} />
        ) : sailing && tab === "log" ? (
          // Until the service is read the ticks and the note stay read-only, and the tab says why: a closed service changes nothing.
          <SailingLogTab sailingId={sailing.id} service={service} serviceLoading={serviceLoading} onReadService={refetchService} />
        ) : sailing ? (
          <EarningsTab
            sailingId={sailing.id}
            heading={{ service: service?.name ?? "", sailing: sailingTitle(sailing), vessel: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), departureDate: sailing.departureDate, containers: containersWords(sailing) }}
            containerType={sailing.containerType} closed={!!service?.closedAt} hasLeft={stageHasLeft(sailing)} onOpenShipments={() => openTab("shipments")} />
        ) : isLoading ? (
          <div className="flex justify-center p-20">
            <Spin size="large" />
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 p-10 text-center text-slate-500" role={notFound ? undefined : "alert"}>
            {notFound ? (
              "Sailing not found."
            ) : (
              <>
                {/* Why, in the server's words, and a way on (Council Outlay 19, T3). */}
                <span>Could not load the sailing - {apiErrorMessage(error)}.</span>
                <Button onClick={() => void refetch()}>Try again</Button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Input, Switch } from "antd";
import { PlusOutlined, SearchOutlined, SettingOutlined } from "@ant-design/icons";
import { ArrowsMergeIcon, CaretRightIcon } from "@phosphor-icons/react";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { useBoardProfits, useCoLoadingBoard, useCoLoadingServices } from "@/hooks/useCoLoadingServices";
import { useMyServicesOnly } from "@/hooks/useMyServicesOnly";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday, formatDate } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { BTN, BTN_PRIMARY, CARD, HINT, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { canManageServices, closedLine, sameLaneWords, searchServices, tileLine, tilesInOrder } from "../_lib/services";
import { byCutoff, lateSailingsFlag, sailingAttention, sailingsAhead, serviceAttention } from "../_lib/attention";
import { cutoffText, cutoffWords, sailingTitle } from "../_lib/sailings";
import { boardDirectionOf, boardShowOf, coordinatedBy, scopedBoard, todayCounts, type BoardDirection, type BoardShow } from "../_lib/today";
import { AgentPortalAs } from "../agent/_components/AgentPortalAs";
import { AttentionChips } from "./AttentionChips";
import { CoLoadingSettingsModal } from "./CoLoadingSettingsModal";
import { AllSchedulesModal } from "./AllSchedulesModal";
import { AccrualsModal } from "./AccrualsModal";
import { RefreshFailed } from "./ReadFailed";
import { SailingsBoard } from "./SailingsBoard";
import { NewServiceModal } from "./NewServiceModal";
import { TodayStrip } from "./TodayStrip";

// Co-Loading's own page: the consolidation hub customer service works in. The bar (New Service on
// the left, the search in the middle, as on Master Jobs) and the company's services as tiles to pick
// from, as Finance shows its pages. The search looks through the services only. Managers and higher
// make services (New Service) and see the closed ones too, after the open ones, to reopen them; for
// everyone else a closed service's tile is gone.
export function CoLoadingOverview() {
  const { services, isLoading, isError, error, refreshFailed, refetch, create } = useCoLoadingServices();
  const { user } = useAuth();
  const isManager = canManageServices(user?.role);
  const message = useMessages();
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accrualsOpen, setAccrualsOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  // Three views of the same work: the services as tiles, every coming sailing in one table (Council Outlay 14, A6), or the
  // agent portal as a handling agent sees it. Kept in the address (?view=sailings, ?view=agent).
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const asked = searchParams.get("view");
  const view = asked === "sailings" || asked === "agent" ? asked : "services";
  // What the board is narrowed to stands in the address too, so a reload, the way back and the bell's link keep it (Council Outlay 19, K8).
  const show = view === "sailings" ? boardShowOf(searchParams.get("show")) : null;
  const direction = view === "sailings" ? boardDirectionOf(searchParams.get("dir")) : null;
  // The bell's link says whose sailings it counted: ?mine=1 a coordinator's own, ?mine=0 a manager's, which are all. It holds until the switch is used.
  const askedMine = searchParams.get("mine");
  const openWith = (next: "services" | "sailings" | "agent", narrowed: { show?: BoardShow | null; direction?: BoardDirection | null } = {}, keep = true) => {
    const params = new URLSearchParams();
    if (next !== "services") params.set("view", next);
    if (narrowed.show) params.set("show", narrowed.show);
    if (narrowed.direction) params.set("dir", narrowed.direction);
    if (askedMine !== null && keep) params.set("mine", askedMine);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  // "My services": only those the person coordinates, remembered in this browser.
  const coordinates = coordinatedBy(services.filter((s) => !s.closedAt), user?.id).length > 0;
  const [mineKept, keepMine] = useMyServicesOnly(user?.id);
  const mine = coordinates && (askedMine === null ? mineKept : askedMine === "1");
  const setMine = (on: boolean) => {
    keepMine(on);
    if (askedMine !== null) openWith(view, { show, direction }, false);
  };
  // A search looks through all of them.
  const shown = useMemo(() => tilesInOrder(searchServices(mine && !query.trim() ? coordinatedBy(services, user?.id) : services, query)), [services, query, mine, user?.id]);
  // Each tile says what is next on its service: read with the board, so the tiles need no read of their own.
  const { board, isError: boardFailed, refetch: refetchBoard } = useCoLoadingBoard();
  // Managers' tiles also mark a box with no costs close to its departure, as the board does.
  const { profits } = useBoardProfits(isManager);
  const today = businessToday();
  const scoped = useMemo(() => board && scopedBoard(board, { direction, mineOf: mine ? user?.id : null }), [board, direction, mine, user?.id]);

  let empty: string | null = null;
  if (isLoading) empty = "Loading services…";
  else if (services.length === 0) empty = isManager ? "No services yet - create the first one with New Service." : "No services are open.";
  else if (shown.length === 0) empty = "No service matches this search.";

  return (
    <div className="bg-slate-50 min-h-full px-4 py-6 md:px-8">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <ArrowsMergeIcon size={22} weight="fill" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className={PAGE_TITLE}>Co-Loading</h1>
            <p className={`${PAGE_SUBTITLE} mt-0.5`}>The consolidation hub for customer service in operations. Pick the service to work in, or see every sailing still to come.</p>
          </div>
        </div>

        <div className={`flex flex-wrap items-center justify-between gap-3 ${CARD} px-4 py-3`}>
          {/* New Service is a manager's; without it the space stays, so the search stays in the middle. */}
          <div className="flex items-center gap-3 shrink-0 min-w-[124px] max-sm:min-w-0">
            {isManager && (
              <button type="button" onClick={() => setAdding(true)} className={BTN_PRIMARY}>
                <PlusOutlined />
                New Service
              </button>
            )}
          </div>
          <div className="flex flex-1 basis-[220px] justify-center min-w-[200px]">
            <Input
              placeholder="Search services..."
              disabled={view !== "services"}
              aria-label="Search services"
              prefix={<SearchOutlined className="text-slate-400" />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              allowClear
              className="w-[320px] max-w-full"
            />
          </div>
          {/* Settings: the share of a box planned with. Everyone sees it; managers change it. */}
          <div className="flex shrink-0 justify-end gap-2 min-w-[124px] max-sm:min-w-0 max-sm:max-w-full max-sm:flex-wrap max-sm:justify-start">
            {/* One schedule of all services, for a customer (Council Outlay 19, S5). */}
            <button type="button" onClick={() => setScheduleOpen(true)} className={BTN}>
              Schedule to send
            </button>
            {/* The month-end accrual list finance needs (Owl Council 2, F10): managers only, as all of the money. */}
            {isManager && (
              <button type="button" onClick={() => setAccrualsOpen(true)} className={BTN}>
                Month-end accruals
              </button>
            )}
            <button type="button" onClick={() => setSettingsOpen(true)} className={BTN}>
              <SettingOutlined />
              Settings
            </button>
          </div>
        </div>

        {/* What waits this morning (Council Outlay 19, K4): over the services and the sailings; the agent portal is the agent's own page. */}
        {scoped && view !== "agent" && <TodayStrip counts={todayCounts(scoped, today)} picked={show} onPick={(next) => openWith("sailings", { show: next, direction })} />}

        <nav aria-label="Views" className="flex gap-0 max-sm:flex-wrap border-b border-slate-200">
          {(
            [
              ["services", "Services"],
              ["sailings", `Sailings to come${scoped ? ` (${sailingsAhead(scoped.sailings, today).length})` : ""}`],
              ["agent", "Agent portal"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-current={view === key ? "page" : undefined}
              onClick={() => openWith(key)}
              className={`-mb-px cursor-pointer border-0 border-b-2 bg-transparent px-3.5 py-2.5 text-[13px] whitespace-nowrap transition-colors ${
                view === key ? "border-indigo-600 font-semibold text-indigo-600" : "border-transparent font-medium text-slate-500 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
          {/* Everyone sees every service; who coordinates some can look at those only. */}
          {coordinates && view !== "agent" && (
            <label className="ml-auto flex cursor-pointer items-center gap-2 self-center py-1.5 text-[13px] text-slate-700 max-sm:ml-0 max-sm:basis-full">
              <Switch size="small" checked={mine} onChange={setMine} aria-label="Only the services you coordinate" />
              My services
            </label>
          )}
        </nav>

        {view === "sailings" ? (
          <SailingsBoard isManager={isManager} show={show} direction={direction} mineOf={mine ? (user?.id ?? null) : null} onNarrow={(narrowed) => openWith("sailings", narrowed)} />
        ) : view === "agent" ? (
          <AgentPortalAs />
        ) : isError ? (
          <LoadFailed what="the services" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
        ) : empty ? (
          <p className={`${HINT} m-0`}>{empty}</p>
        ) : (
          <>
          {refreshFailed && <RefreshFailed boxed what="list of services" onRetry={refetch} />}
          {/* Without the board the tiles only lack their "Next" line and marks, which would read as nothing waiting: said instead. */}
          {!board && boardFailed && (
            <p className={`${HINT} m-0 flex flex-wrap items-center gap-2`} role="alert">
              Could not load the sailings to come, so the tiles do not show what is next or what needs a look.
              <button type="button" className={BTN} onClick={() => void refetchBoard()}>
                Try again
              </button>
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((s) => (
              <Link
                key={s.id}
                href={`/co-loading/${s.id}`}
                // A closed service (a manager's tile only) is greyed, marked Closed, when and by whom.
                className={`${CARD} group flex items-center gap-4 px-5 py-4 no-underline transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  s.closedAt ? "!bg-slate-50 border-dashed" : ""
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={`min-w-0 text-[14px] font-semibold [overflow-wrap:anywhere] group-hover:text-indigo-700 ${s.closedAt ? "text-slate-500" : "text-slate-900"}`}>{s.name}</span>
                    {s.closedAt && <Pill tone="slate">Closed</Pill>}
                  </span>
                  <span className={`block ${HINT} mt-1`}>{tileLine(s)}</span>
                  {/* A long unbroken word (a link, a reference) wraps instead of running out of the tile. */}
                  {s.note && <span className={`block ${HINT} mt-0.5 [overflow-wrap:anywhere]`}>{s.note}</span>}
                  {s.closedAt && <span className={`block ${HINT} mt-0.5`}>{closedLine(s, formatDate)} · hidden from users</span>}
                  {/* Two open services of one lane (Test Council S1-13): a manager closes one. */}
                  {!s.closedAt && sameLaneWords(s, isManager) && <span className="mt-0.5 block text-[12px] font-medium text-red-600">{sameLaneWords(s, isManager)}</span>}
                  {/* What is next on the service: its soonest sailing by cut-off, and what needs a look (Council Outlay 14, A6 and A7). */}
                  {!s.closedAt &&
                    board &&
                    (() => {
                      // A late sailing is none of those to come: it is only marked.
                      const all = board.sailings.filter((x) => x.serviceId === s.id);
                      const mine = byCutoff(sailingsAhead(all, today));
                      const next = mine[0];
                      const service = board.services.find((x) => x.id === s.id);
                      const profit = next && profits.get(next.id);
                      const near = next ? cutoffWords(next.cutoffDate, today) : "";
                      return (
                        <span className="mt-2 flex flex-col gap-1">
                          {next && (
                            <span className="text-[12px] text-slate-700">
                              Next: <span className="font-semibold">{sailingTitle(next)}</span>
                              {next.cutoffDate ? ` · cut-off ${cutoffText(next.cutoffDate, next.cutoffTime, formatDate)}${near ? ` (${near})` : ""}` : " · no cut-off"}
                              {next.fill && next.fill.fullPct !== null ? ` · box ${next.fill.fullPct}%` : ""}
                              {mine.length > 1 ? ` · ${mine.length} sailings to come` : ""}
                            </span>
                          )}
                          <AttentionChips flags={[...lateSailingsFlag(all, today), ...(next ? sailingAttention(next, today, isManager && profit ? profit.boxCostsSet : undefined) : []), ...(service ? serviceAttention(service, mine.length) : [])]} />
                        </span>
                      );
                    })()}
                </span>
                <CaretRightIcon size={16} weight="bold" aria-hidden className="shrink-0 text-slate-400 group-hover:text-indigo-600" />
              </Link>
            ))}
          </div>
          </>
        )}
      </div>

      <CoLoadingSettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      {isManager && <AccrualsModal open={accrualsOpen} onClose={() => setAccrualsOpen(false)} />}
      <NewServiceModal
        open={adding}
        onClose={() => setAdding(false)}
        saving={create.isPending}
        onCreate={async (input) => {
          const { service } = await create.mutateAsync(input);
          message.success(`Service "${service.name}" created`);
          return service;
        }}
      />
      <AllSchedulesModal open={scheduleOpen} onClose={() => setScheduleOpen(false)} services={services} sailings={board?.sailings ?? null} failed={boardFailed} onRetry={refetchBoard} />
    </div>
  );
}

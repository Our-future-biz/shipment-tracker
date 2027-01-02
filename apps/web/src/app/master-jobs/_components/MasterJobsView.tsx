"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, Spin } from "antd";
import { useMessages } from "@/lib/toast";
import { CalendarOutlined, CopyOutlined, DeleteOutlined, FileSearchOutlined, InboxOutlined } from "@ant-design/icons";
import { BTN, CARD } from "@/styles/ui";
import { BackLink } from "@/components/BackLink";
import { ConfirmModal } from "@/components/ConfirmModal";
import type { KeptGridView } from "@/components/AppGrid";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { confirmLeave } from "@/lib/confirmLeave";
import { useMasterJobHandOverSeen } from "@/hooks/useShipmentNotes";
import { answerLost } from "@/lib/masterJobLink";
import { replaceQuery, replaceSearchParams } from "@/lib/urlParams";
import { pastMarker } from "@/hooks/useUnsavedGuard";
import { useDeleteMasterJob, useMasterJob, useMasterJobs, useUpdateMasterJob, type MasterJobItem } from "@/hooks/useMasterJobs";
import { MasterJobsList } from "./MasterJobsList";
import { MJ_ANCHORS, MJ_DATE_ROWS, MblDetailsTab } from "./MblDetailsTab";
import { MasterJobShipments } from "./MasterJobShipments";
import { ContainerPlanCard } from "./ContainerPlanCard";
import { MasterJobContainers } from "./MasterJobContainers";
import { FULL_LOAD, isCancelled, loadTypeLabel } from "@/lib/enums";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { MasterJobFacts } from "./MasterJobFacts";
import { MasterJobStatusLine } from "./MasterJobMarks";
import { CARD_BODY_PADDED, MasterJobCard, jumpTo, useCardsSettled } from "./MasterJobFields";
import { MasterJobCostsTab } from "./MasterJobCostsTab";
import { MasterJobCountedTwice } from "./MasterJobCountedTwice";
import { MasterJobDocumentsTab } from "./MasterJobDocumentsTab";
import { DeletedMasterJob, MasterJobHistoryTab } from "./MasterJobHistoryTab";
import { MasterJobTrackingTab } from "./MasterJobTrackingTab";
import { MasterJobReadNoticeModal } from "./MasterJobReadNoticeModal";
import { NewMasterJobDialog } from "./NewMasterJobDialog";
import { NewScheduleModal } from "./NewScheduleModal";
import { masterBolWord, showsContainerTab } from "@/app/shipments/[jobNumber]/freightModeFields";
import { rolledLock, syncedLock } from "../_lib/fieldSave";
import { goTo, listParamsOf, openParams } from "../_lib/listAddress";
import { masterJobModeOf, masterJobNamesOf } from "../_lib/masterJobWords";

// Tabs of an opened master job; more will follow. Documents sits where it does on a shipment, after the costs.
const DETAIL_TABS = [
  { key: "mbl", label: "MBL Details" },
  { key: "containers", label: "Container Details" },
  { key: "shipments", label: "Linked Shipments" },
  { key: "costs", label: "Costs Breakdown" },
  { key: "documents", label: "Documents" },
  { key: "tracking", label: "Tracking" },
  { key: "history", label: "History" },
] as const;
type DetailTab = (typeof DETAIL_TABS)[number]["key"];
type Mark = MasterJobItem["marks"][number];

/** The date row a mark is about; null for one that is put right on a tab. */
const rowOfMark = (mark: Mark) => (mark.key === "eta_passed" ? MJ_ANCHORS.eta : mark.key === "etd_passed" ? MJ_ANCHORS.etd : null);

/**
 * Jumps to a date's row on MBL Details. A row the user's field choice hides is not on the page: the
 * jump lands on its card, Key Dates, and the answer says why the row is not there (null when it is).
 */
function jumpToDateRow(target: string): string | null {
  if (jumpTo(target)) return null;
  jumpTo(MJ_ANCHORS.dates);
  const name = MJ_DATE_ROWS[target] ?? "The date";
  return `${name} is hidden in Key Dates: choose it in the card's fields, or use Show all, to see it`;
}
const isDetailTab = (key: string | null): key is DetailTab => DETAIL_TABS.some((t) => t.key === key);

/**
 * The tabs of a master job in the words of its freight mode (mock test S21-044): an air master job's MAWB
 * Details (a Domestic one's MBL Details, as its shipments: masterJobNamesOf), and its Container Details only once it
 * has a container - as an air shipment's (showsContainerTab).
 */
export function masterJobTabs(names: ReturnType<typeof masterJobNamesOf>, containerCount: number): { key: DetailTab; label: string }[] {
  return DETAIL_TABS.filter((t) => t.key !== "containers" || showsContainerTab(names.freightMode, containerCount)).map((t) =>
    t.key === "mbl" ? { key: t.key, label: `${masterBolWord(names)} Details` } : { key: t.key, label: t.label },
  );
}

// Master Jobs in the same shape as Customs: a list, and a master job opened
// inside the page (?open=<id>) with its tabs (?tab=<key>). Back returns to the
// list exactly as it was left — only the opened master job and its tab leave the URL.
export function MasterJobsView() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const message = useMessages();
  const openId = searchParams.get("open");

  const list = useMasterJobs({ shown: !openId });
  // The list's page, sorting and ticks, while a master job is open in its place.
  const gridView = useRef<KeptGridView["current"]>(null);
  const deleteMasterJob = useDeleteMasterJob();
  const updateMasterJob = useUpdateMasterJob();
  // The master job (its id) asked to be deleted, so the question never carries over to another one opened.
  // The master job as the page showed it when Delete was clicked: the server refuses the delete once it has changed since.
  const [deleting, setDeleting] = useState<{ id: string; unchangedSince: string } | null>(null);
  const detail = useMasterJob(openId);
  useMasterJobHandOverSeen(detail.masterJob?.id ?? "");
  // The tab is in the URL, as on a shipment: a reload or a link opens it. MBL Details, the
  // first, is left out, so a master job opened from the list starts there.
  const rawTab = searchParams.get("tab");
  const detailTab: DetailTab = isDetailTab(rawTab) ? rawTab : "mbl";
  // In the address at once, with no request: what the tab shows is here already (a slow network or none). False when
  // the user stays on the tab, for the containers or files typed there and not saved.
  const setDetailTab = (tab: DetailTab): boolean => {
    if (tab !== detailTab) {
      if (!confirmLeave()) return false;
      // Colleagues' changes: the header and the tab then say the same.
      void detail.reload();
      pastMarker(() => replaceSearchParams(pathname, { tab: tab === "mbl" ? null : tab }));
    }
    return true;
  };

  // Back to the list as it was left: its search and filters stay, only the opened master job and its tab go.
  const listQs = listParamsOf(searchParams.toString()).toString();
  const listHref = listQs ? `/master-jobs?${listQs}` : "/master-jobs";

  // Where the user is once the server has answered: they may have gone on to another page meanwhile, and stay there.
  const onPage = useRef(true);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);
  const stillOn = (id: string | null) => onPage.current && new URLSearchParams(window.location.search).get("open") === id;

  // The window of a new master job: an empty one, or a copy of the one open. Closed when another page of it opens.
  const [creating, setCreating] = useState<{ on: string | null; from: MasterJobItem | null } | null>(null);
  const newWindow = (
    <NewMasterJobDialog
      open={creating !== null && creating.on === openId}
      from={creating?.from ?? null}
      onClose={() => setCreating(null)}
      onCreated={(made) => {
        const here = stillOn(creating?.on ?? null);
        setCreating(null);
        // A note typed on this page and not saved: whoever stays with it finds the new one in the list.
        if (here && confirmLeave()) pastMarker(() => goTo(openParams(window.location.search, made.id)));
      }}
    />
  );

  const mj = detail.masterJob;
  const { user } = useAuth();
  // The new schedule goes onto every shipment that sails: the server refuses it over one the user may not change.
  const notTheirs = detail.shipments.filter((s) => !canChangeShipmentDetails(user, s));

  // The window of a new schedule or of a carrier's notice, on the master job it was opened on. Then on to its customers.
  const [carrier, setCarrier] = useState<{ on: string; window: "schedule" | "notice" } | null>(null);
  const carrierWindow = mj && carrier?.on === mj.id ? carrier.window : null;
  const toCustomers = () => {
    setCarrier(null);
    setDetailTab("tracking");
  };

  // Only an empty one is deleted: the server says what it still has.
  const handleDelete = async ({ id, unchangedSince }: { id: string; unchangedSince: string }, mczNumber: string) => {
    try {
      await deleteMasterJob.mutateAsync({ id, unchangedSince });
      message.success(`${mczNumber} deleted`);
      if (stillOn(id)) pastMarker(() => replaceQuery(pathname, listParamsOf(window.location.search)));
    } catch (err) {
      message.error(answerLost(err) ? `It is not known whether ${mczNumber} was deleted: ${apiErrorMessage(err)}` : apiErrorMessage(err));
    } finally {
      setDeleting(null);
    }
  };
  const tabs = masterJobTabs(masterJobNamesOf(mj ?? {}), detail.containers.length);
  // A tab the master job does not show (an air master job's Container Details with none) opens the first.
  const shownTab: DetailTab = tabs.some((t) => t.key === detailTab) ? detailTab : "mbl";

  // A date that waits for MBL Details, and for the user's choice of rows there: until it is read a hidden row is on
  // the page for a moment, and the jump went to it without a word (MJ30-0462).
  const [pendingJump, setPendingJump] = useState<{ on: string | null; target: string; arriving?: boolean } | null>(null);
  const cardsSettled = useCardsSettled();
  const hasTabs = !!mj;
  useEffect(() => {
    if (!pendingJump) return;
    // Clicked in the list: the master job is on its way.
    if (!openId && pendingJump.arriving) return;
    // Another master job by now, or the list: the date clicked is not there.
    if (pendingJump.on !== openId) return setPendingJump(null);
    // It is here: left again before it is read, the jump does not wait for the next time it is opened.
    if (pendingJump.arriving) return setPendingJump({ ...pendingJump, arriving: false });
    if (!hasTabs || shownTab !== "mbl" || !cardsSettled) return;
    const hidden = jumpToDateRow(pendingJump.target);
    if (hidden) message.info(hidden);
    setPendingJump(null);
  }, [openId, hasTabs, shownTab, pendingJump, cardsSettled, message]);

  // On a phone the strip is wider than the screen: the open tab is brought into it (a reload on Tracking).
  const tabStrip = useRef<HTMLElement>(null);
  useEffect(() => {
    const strip = tabStrip.current;
    const open = strip?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
    if (!strip || !open) return;
    const box = strip.getBoundingClientRect();
    if (open.left < box.left) strip.scrollLeft += open.left - box.left;
    else if (open.right > box.right) strip.scrollLeft += open.right - box.right;
  }, [shownTab, hasTabs]);

  // Cancelled ones stay listed but are not counted, here and in the header.
  const linked = detail.shipments.filter((s) => !isCancelled(s.status)).length;

  // A count in the summary opens its tab (Container Details, Linked Shipments); a date jumps to its
  // row on MBL Details, opening that tab first when another is open.
  const jumpFromFacts = (target: string) => {
    if (target === MJ_ANCHORS.shipments || target === MJ_ANCHORS.containers) {
      setDetailTab(target === MJ_ANCHORS.shipments ? "shipments" : "containers");
      return;
    }
    if (shownTab === "mbl" || setDetailTab("mbl")) setPendingJump({ on: openId, target });
  };

  // What needs a look opens where it is put right: a late date at its row, the rest on their tab.
  const openMark = (mark: Mark) => {
    const row = rowOfMark(mark);
    if (row) jumpFromFacts(row);
    else setDetailTab(mark.tab);
  };
  // The same from the list, once the master job is open.
  const openMarkOf = useCallback((id: string, mark: Mark) => {
    const row = rowOfMark(mark);
    setPendingJump(row && { on: id, target: row, arriving: true });
    goTo(openParams(window.location.search, id, mark.tab));
  }, []);

  // An opened master job: the shipment detail page's shape - a white header band with the
  // actions row, the summary card and the tab strip, then the tab content.
  if (openId) {
    return (
      <div className="bg-slate-50 min-h-full">
        {/* ── Header ── */}
        <div className="bg-white border-b border-slate-200 px-4 md:px-6 pt-3.5 pb-0">
          {/* The way back is the app's back link; the row keeps the height of Shipment Details'
              action row, so the summary card sits where it does there. */}
          <div className="flex items-center justify-between gap-x-6 gap-y-2 flex-wrap min-h-8 print:hidden">
            <BackLink href={listHref} onBack={() => goTo(listParamsOf(window.location.search))}>Master Jobs</BackLink>
            {mj && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={BTN} title="The carrier's new vessel, dates and closings in one save, also when it was rolled" onClick={() => setCarrier({ on: mj.id, window: "schedule" })}>
                  <CalendarOutlined />
                  New schedule
                </button>
                <button type="button" className={BTN} title="Paste a carrier's message or choose its file, and tick what to keep" onClick={() => setCarrier({ on: mj.id, window: "notice" })}>
                  <FileSearchOutlined />
                  Read a notice
                </button>
                <button
                  type="button"
                  className={BTN}
                  title="A new master job with this one's lane, line, depots and equipment"
                  onClick={() => setCreating({ on: mj.id, from: mj })}
                >
                  <CopyOutlined />
                  Copy
                </button>
                <button type="button" className={BTN} onClick={() => setDeleting({ id: mj.id, unchangedSince: mj.updatedAt })}>
                  <DeleteOutlined />
                  Delete
                </button>
              </div>
            )}
          </div>

          {mj && (
            <ConfirmModal
              open={deleting?.id === mj.id}
              danger
              title={`Delete ${mj.mczNumber}?`}
              description="Only an empty master job can be deleted: one with no shipments, costs, documents or warehouse containers. This cannot be undone."
              confirmLabel="Delete"
              loading={deleteMasterJob.isPending}
              // Once confirmed it can't be stopped: the question stays until the server has answered.
              cancelDisabled={deleteMasterJob.isPending}
              onClose={() => {
                if (!deleteMasterJob.isPending) setDeleting(null);
              }}
              onConfirm={() => {
                if (deleting) void handleDelete(deleting, mj.mczNumber);
              }}
            />
          )}

          {mj && (
            <>
              {/* The master job at a glance - its number first - above the tabs, on every tab */}
              <div className={`${CARD} mt-3 px-5 pt-3 pb-2.5`}>
                <MasterJobFacts masterJob={mj} shipments={detail.shipments} onJump={jumpFromFacts} />
                <MasterJobStatusLine
                  masterJob={mj}
                  warehouseContainers={detail.warehouseContainers}
                  note={detail.handoverNote?.note ?? ""}
                  onOpenNote={() => setDetailTab("history")}
                  onOpen={openMark}
                />
              </div>

              {/* Tabs, in the shipment header's look */}
              <nav ref={tabStrip} aria-label="Master job sections" className="flex gap-0 mt-3.5 -mb-px overflow-x-auto print:hidden">
                {tabs.map((tab) => {
                  const selected = shownTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      aria-current={selected ? "page" : undefined}
                      onClick={() => {
                        // A tab picked by hand drops a date's jump still on its way.
                        setPendingJump(null);
                        setDetailTab(tab.key);
                      }}
                      className={`px-[9px] min-[1400px]:px-3.5 2xl:px-4 py-2.5 text-[13px] whitespace-nowrap cursor-pointer transition-colors bg-transparent border-0 border-b-2 ${
                        selected
                          ? "font-semibold text-indigo-600 border-indigo-600"
                          : "font-medium text-slate-500 border-transparent hover:text-slate-900"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </nav>
            </>
          )}
          {!mj && <div className="h-3.5" />}
        </div>

        {/* ── Tab content ── */}
        <div className="px-4 md:px-6 pt-4 pb-8">
          {mj ? (
            shownTab === "containers" ? (
              // The master job's containers, which go on to its houses (as the card used to show them on MBL Details), and
              // the plan of those without a number yet. The plan is keyed: what is typed belongs to this master job.
              <div className="space-y-4">
                <MasterJobContainers
                  id={MJ_ANCHORS.containers}
                  fullLoadName={mj.loadType === FULL_LOAD ? loadTypeLabel(FULL_LOAD, masterJobModeOf(mj)) : undefined}
                  containers={detail.containers}
                  shipments={detail.shipments}
                  differences={detail.containerDifferences}
                  onSave={(containers) => detail.setContainers.mutateAsync(containers)}
                />
                <ContainerPlanCard key={mj.id} masterJob={mj} shipments={detail.shipments} numbered={detail.containers.length} />
              </div>
            ) : shownTab === "shipments" ? (
              // The houses on this master job, with Add and Remove: who they are (Details) or where each
              // one stands (Status), switched inside the card. Keyed: the shipments ticked to link belong to this master job.
              <MasterJobCard
                id={MJ_ANCHORS.shipments}
                icon={<InboxOutlined />}
                title={`Linked shipments (${linked})`}
                bodyClassName={CARD_BODY_PADDED}
              >
                <MasterJobShipments
                  key={mj.id}
                  masterJob={mj}
                  shipments={detail.shipments}
                  bolWord={masterBolWord(masterJobNamesOf(mj))}
                  onLink={(ids) => detail.linkShipments.mutateAsync(ids)}
                  onUnlink={(id) => detail.unlinkShipment.mutateAsync(id)}
                />
              </MasterJobCard>
            ) : shownTab === "costs" ? (
              // Keyed: the offers of Estimates from Tariffs, and a line whose adding got no answer, belong to this master job.
              <MasterJobCostsTab key={mj.id} masterJob={mj} bolWord={masterBolWord(masterJobNamesOf(mj))} />
            ) : shownTab === "documents" ? (
              // The master job's own files, apart from its houses' documents. Keyed: files waiting in the
              // box (and the search) belong to this master job and never carry over to the next one opened.
              <MasterJobDocumentsTab key={mj.id} masterJob={mj} />
            ) : shownTab === "tracking" ? (
              <MasterJobTrackingTab key={mj.id} masterJob={mj} onOpen={setDetailTab} hasContainerTab={tabs.some((t) => t.key === "containers")} />
            ) : shownTab === "history" ? (
              // Keyed: a note typed here belongs to this master job.
              <MasterJobHistoryTab
                key={mj.id}
                masterJob={mj}
                note={detail.handoverNote}
                savingNote={detail.setNote.isPending}
                onSaveNote={(request) => detail.setNote.mutateAsync(request)}
              />
            ) : (
              // Keyed, and saved by its own id: what is typed belongs to the master job it was typed in, also when
              // the browser's Back has opened another by the time it is sent (KeepTyped).
              <MblDetailsTab key={mj.id} masterJob={mj} onSave={(data) => updateMasterJob.mutateAsync({ id: mj.id, data })} />
            )
          ) : detail.isLoading ? (
            <div className="flex justify-center p-20">
              <Spin size="large" />
            </div>
          ) : detail.isError ? (
            // "Not found" is said only when the server said so; a request that failed is tried again.
            <div className="p-10 text-center text-slate-500">
              Could not load the master job - {detail.error}.{" "}
              <Button size="small" onClick={() => detail.reload()}>
                Retry
              </Button>
            </div>
          ) : (
            <DeletedMasterJob id={openId} />
          )}
        </div>
        {newWindow}
        {mj && carrierWindow === "schedule" && <NewScheduleModal key={mj.id} masterJob={mj} lock={syncedLock("vessel", notTheirs)} rolledLock={rolledLock(notTheirs)} onClose={() => setCarrier(null)} onSaved={toCustomers} />}
        {mj && carrierWindow === "notice" && (
          <MasterJobReadNoticeModal key={mj.id} masterJob={mj} onClose={() => setCarrier(null)} onKept={(datesMoved) => (datesMoved ? toCustomers() : setCarrier(null))} />
        )}
      </div>
    );
  }

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto">
        <MasterJobCountedTwice />
        <MasterJobsList
          masterJobs={list.masterJobs}
          isLoading={list.isLoading}
          isError={list.isError}
          loadError={list.error}
          staleSince={list.staleSince}
          isFetching={list.isFetching}
          onReload={list.reload}
          onCreate={() => setCreating({ on: null, from: null })}
          onOpenMark={openMarkOf}
          gridView={gridView}
        />
      </div>
      {newWindow}
    </div>
  );
}

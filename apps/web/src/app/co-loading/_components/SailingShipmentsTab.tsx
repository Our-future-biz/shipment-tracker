"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, Checkbox, Dropdown, Input, Modal, Radio, Space, Spin, Tooltip, type InputRef } from "antd";
import {
  CopyOutlined,
  DisconnectOutlined,
  DownOutlined,
  FileTextOutlined,
  SwapOutlined,
  EllipsisOutlined,
  PlusOutlined,
  SearchOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import type { interfaces } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api";
import { useDebounced } from "@/hooks/useDebounced";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useShipments, type ShipmentItem } from "@/hooks/useShipments";
import { LinkedDiffersModal, type LinkedDiffers } from "@/components/coLoading/LinkedDiffersModal";
import { ConfirmBookings, type JustLinked } from "./ConfirmBookings";
import { useCoLoadingSailings, useSailingCandidates, useSailingMasterJob, useSailingRemoved, useSailingRest, useSailingShipmentFacts, useSailingShipmentLinks, useSailingUtilization, type CoLoadingSailing } from "@/hooks/useCoLoadingServices";
import { linkedCount } from "@/app/shipments/_components/MasterJobDialog";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { isWarehouseState, measuredLines, storageWords, WAREHOUSE_STATE_TONE, warehouseStateHint, warehouseStateWords, type ShipmentWarehouseState } from "../_lib/warehouseState";
import { countedText } from "../_lib/agentCargo";
import { insideOf, insideTabs, isInside, isSearched, type Inside } from "../_lib/inTheBox";
import { CountChip, PillTabs, SectionCard } from "@/components/SectionCard";
import { shipmentDeclaredFigures } from "@/lib/cargo";
import { businessToday, formatDate, businessDateTime } from "@/lib/date";
import { CANCELLED_STATUS } from "@/lib/enums";
import { placeCodeOf } from "@/lib/places";
import { useMessages } from "@/lib/toast";
import { ADD_BTN, EMPTY_STATE, HINT, LINK, MODAL_TITLE, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { sinceLinkedWords, boxCargoOf, cutoffWarning, movedCargo, notThisServiceWords, leftOutWords, oddInBox, oddWarning, overfillWarning, linkedCargo, removedCountWords, roomUnknownWords, tableCbm, tableKg, type BoxUtilization, isAboard, safetyPapersWords } from "../_lib/boxUtilization";
import { downloadCsv } from "@/lib/csv";
import { listFailedWords, listUnready, loadListCells, loadListFileName, loadListOf, manifestCells, manifestMissingOf, manifestNotReady, manifestsOf, type LoadListKind } from "@/lib/loadList";
import { downloadLoadListPdf, NO_FONT_WORDS } from "@/lib/loadListPdf";
import { LOAD_PART, LOAD_STATE_HINT, LOAD_STATE_LABEL, LOAD_STATE_TONE, LOAD_STATES, linkWords, loadStateOf, marksAllowed, marksLine, markTargets, markWords, moveWords, shortShippedAsks, type LoadState } from "../_lib/loadState";
import { useAuth } from "@/lib/auth/AuthContext";
import { canManageServices } from "../_lib/services";
import { canLoadPart, NOTHING_SAID, reasonMissing, SHORT_REASONS, type Said } from "../_lib/agentRecord";
import { LoadedPartModal } from "./LoadedPartModal";
import { RestModal } from "./RestModal";
import { TakenOffList } from "./TakenOffList";
import { restLine } from "../_lib/rest";
import { CustomsCell } from "./CustomsCell";
import { NoMrnModal } from "./NoMrnModal";
import { ReasonFields } from "./ReasonFields";
import { ShortShippedModal } from "./ShortShippedModal";
import { linkScreeningWarning, shipmentScreeningMarks, tickedScreeningRead, tickedScreenings, type ShipmentScreening } from "../_lib/attention";
import { closedWords, cutoffState, cutoffText, lateWords, leftMeanwhileWords, LINK_AT_ONCE_MAX, nextSailingAfter, noNextWords, SAILING_STAGE_LABEL, sailingTitle, stageHasLeft, stageOf, statusBeforeDeparture, stillToLink, tooManyWords } from "../_lib/sailings";
import { loadedWithoutMrn } from "../_lib/customs";
import { copyResultWords, differsWords, toCopyOf } from "../_lib/shipmentFacts";
import { CopyToShipmentsModal } from "./CopyToShipmentsModal";
import { SetStatusModal } from "./SetStatusModal";
import { MoveShipmentModal } from "./MoveShipmentModal";
import { RemoveFromSailingModal } from "./RemoveFromSailingModal";

/** The sailing's Master Job as last read; null while it has not been. */
type SailingMasterJobRead = ReturnType<typeof useSailingMasterJob>["data"];

// The picker's head stays put while its rows scroll, as the master job's picker does.
const PICK_TH = `${TH} sticky top-0 z-10 bg-white`;

// A cell's text, cut short with the whole of it on hover, or a dash.
const cell = (v: string | null | undefined) => (v ? <span title={v}>{v}</span> : EMPTY_CELL);

/**
 * A sailing's Linked shipments tab: the shipments in its box, in a section card as the sailing's
 * other tabs have, with "+" to link more and "⋯ → Remove from sailing" on each. Only the service's
 * own shipments (its Service Name) that are on no sailing yet are offered: a shipment sits in one
 * box at a time.
 * Anyone links and removes; nothing while the service is closed.
 */
export function SailingShipmentsTab({
  sailing,
  serviceLabel,
  serviceName,
  serviceMode,
  serviceDirection,
  closed,
}: {
  sailing: CoLoadingSailing;
  /** The service's own name ("Import from Shanghai"), for the load list's heading. */
  serviceLabel: string;
  serviceName: string;
  /** The service's mode of transport: a shipment of another kind is remarked on before it is linked. */
  serviceMode: string;
  /** The service's direction (import or export): a shipment going the other way is not for this box. */
  serviceDirection: string;
  closed: boolean;
}) {
  const { shipments: linked, total: linkedTotal, isLoading, isError, error: linkedError, refetch: refetchLinked } = useShipments({ sailing: sailing.id, fresh: true });
  const { link, unlink, move, moveMany, unlinkMany, mark } = useSailingShipmentLinks(sailing.id);
  // Several at once (Council Outlay 14, A9): ticked rows are moved or removed together, with one reason.
  const [ticked, setTicked] = useState<string[]>([]);
  const [bulk, setBulk] = useState<"move" | "roll" | "remove" | null>(null);
  // The ticked ones as the dialog was opened: one that leaves the sailing behind it is named there, never dropped without a word.
  const [bulkOpened, setBulkOpened] = useState<{ id: string; jobNumber: string }[]>([]);
  // The ticked ones' status, set together (Council Outlay 19, K2).
  const [settingStatus, setSettingStatus] = useState(false);
  // Just linked, and holding another vessel or date than the sailing: asked with old and new (Council Outlay 19, K1).
  const [differing, setDiffering] = useState<LinkedDiffers | null>(null);
  // Just linked: their booking confirmations are offered (Council Outlay 19, S4).
  const [justLinked, setJustLinked] = useState<JustLinked | null>(null);
  const openBulk = (kind: "move" | "roll" | "remove") => {
    setBulkOpened(linked.filter((s) => ticked.includes(s.id)).map((s) => ({ id: s.id, jobNumber: s.jobNumber })));
    setBulk(kind);
  };
  // The biggest first, to find what to roll when a box is over; null: as the list comes.
  const [sortBy, setSortBy] = useState<"weightKg" | "volumeCbm" | null>(null);
  // The sailing cargo is rolled to: the next one of the service still to come.
  const { sailings: siblings, isLoading: siblingsLoading, isError: siblingsFailed, error: siblingsError } = useCoLoadingSailings(sailing.serviceId);
  const next = useMemo(() => nextSailingAfter(sailing, siblings, businessToday()), [sailing, siblings]);
  // The list holds this sailing itself once read: empty, it was not read, and "no other sailing to come" would be a guess.
  const siblingsUnread = siblings.length === 0 && (siblingsLoading || siblingsFailed);
  const rollHint = siblingsFailed && siblings.length === 0 ? `The service's sailings could not be read - ${apiErrorMessage(siblingsError)}.` : siblingsUnread ? "Reading the service's sailings…" : next ? "" : noNextWords(sailing, siblings, businessToday());
  const [toMove, setToMove] = useState<ShipmentItem | null>(null);
  // The figures are the box's own (Box utilization): each shipment's cargo lines, else its typed
  // totals, in kg. While they are read, the same rule is applied to the shipment here (boxCargoOf).
  const { box, isError: boxFailed, refetch: refetchBox } = useSailingUtilization(sailing.id);
  const partOf = new Map((box?.rows ?? []).map((row) => [row.shipmentId, row]));
  const figuresOf = (s: ShipmentItem) => partOf.get(s.id) ?? boxCargoOf(s);
  // What a move of these brings to the other sailing's box, and what stands against cargo on the next one.
  const cargoOf = (moved: readonly ShipmentItem[]) => movedCargo(moved.map((s) => partOf.get(s.id) ?? { counted: s.status !== CANCELLED_STATUS, ...boxCargoOf(s) }));
  const nextLate = next ? lateWords(next, businessToday()) : "";
  const inOrder = sortBy ? [...linked].sort((a, b) => figuresOf(b)[sortBy] - figuresOf(a)[sortBy]) : linked;
  // Which of them are shown (Council Outlay 19, K8): by the mark in the box, kept in the address, and by a search. A ticked one always
  // is, so nothing is done with a shipment that is not on the screen; what a new filter leaves out is unticked. The marks are the
  // box's: until it is read, all are shown.
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const inside = box ? insideOf(searchParams.get("in")) : null;
  const [search, setSearch] = useState("");
  const matches = (s: ShipmentItem, by: Inside | null, query: string) => isInside(partOf.get(s.id), by) && isSearched(s, query);
  const shipments = inOrder.filter((s) => matches(s, inside, search) || ticked.includes(s.id));
  const narrowed = inside !== null || search.trim() !== "";
  const narrow = (by: Inside | null, query: string) => {
    setSearch(query);
    setTicked((prev) => prev.filter((id) => linked.some((s) => s.id === id && matches(s, by, query))));
    if (by === inside) return;
    const params = new URLSearchParams(searchParams.toString());
    if (by) params.set("in", by);
    else params.delete("in");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };
  // Where each one's cargo stands in our own warehouse, on the box's own rows: shown for every company, while the
  // warehouse answers.
  const warehouseShown = box?.warehouseShown ?? false;
  const tolerancePct = box?.tolerancePct ?? 5;
  // What customs holds of each (Council Outlay 19, C5): while customs clears any of them, and their files were read.
  const customsShown = (box?.rows ?? []).some((r) => r.customs);
  const warehouseCell = (w: ShipmentWarehouseState | undefined, declared: { weightKg: number; volumeCbm: number; totalKg: number }) => {
    if (!w) return <Tooltip title="The warehouse has no record of this shipment">{EMPTY_CELL}</Tooltip>;
    // What the warehouse measured beside what was declared (Owl Council 2, F4), and storage past free time (F7).
    const lines = measuredLines(w, declared, tolerancePct);
    const storage = storageWords(w);
    return (
      <div className="flex flex-col items-start gap-0.5">
        <Tooltip title={warehouseStateHint(w, businessDateTime)}>
          <span>
            <Pill className="!whitespace-normal" tone={isWarehouseState(w.state) ? WAREHOUSE_STATE_TONE[w.state] : "slate"}>{warehouseStateWords(w)}</Pill>
          </span>
        </Tooltip>
        {lines.map((l) => (
          <span
            key={l.text}
            className={`whitespace-normal text-[11px] tabular-nums ${l.over ? "font-semibold text-red-600" : "text-slate-500"}`}
            title={l.hint}
          >
            {l.text}
          </span>
        ))}
        {storage && (
          <span className="whitespace-normal text-[11px] font-semibold text-amber-700" title="Bill it, unless we rolled the cargo ourselves">
            {storage}
          </span>
        )}
      </div>
    );
  };
  // On a sailing set to Departed or later: the shipments whose status still says they have not sailed - but for the Short-shipped, which did not.
  const behind = stageHasLeft(sailing) ? linked.filter((s) => statusBeforeDeparture(s.status) && loadStateOf(partOf.get(s.id)) !== "short_shipped") : [];
  // Where each stands in the box, marked by hand (Owl Council 2, L1): what "sailed" and the load list go by.
  const marks = marksLine(box?.rows ?? []);
  // Left behind and still on a sailing that has left: to move on to a sailing still to come.
  const leftBehind = stageHasLeft(sailing) ? linked.filter((s) => partOf.get(s.id)?.counted && loadStateOf(partOf.get(s.id)) === "short_shipped") : [];
  // Short-shipped asks why, always (Council Outlay 18, T6) - and on the sailing's Master Job, or while that is not known yet, whether to take it off (Test Council S1-01).
  const [shortShipping, setShortShipping] = useState<{ ids: string[]; what: string; bulk: boolean } | null>(null);
  // `bulk`: the ticked ones, unticked once marked, as after a move or a removal.
  const markNow = async (shipmentIds: string[], state: LoadState, what: string, bulk: boolean, said: { leaveMasterJob?: boolean; shortReason?: string; shortNote?: string; loadedColli?: number | null; noMrnReason?: string } = {}) => {
    say(markWords(await mark.mutateAsync({ shipmentIds, state, ...said }), state, what));
    if (bulk) setTicked([]);
  };
  const onMasterJobOf = (masterJobData: SailingMasterJobRead, shipmentIds: string[]) => {
    const onMasterJob = new Set((masterJobData?.shipments ?? []).filter((r) => r.place === "on").map((r) => r.shipmentId));
    return masterJobData?.masterJob ? shipmentIds.filter((id) => onMasterJob.has(id)).length : 0;
  };
  const asksFirst = (masterJobData: SailingMasterJobRead, shipmentIds: string[]) => shortShippedAsks({ answered: !!masterJobData, onMasterJob: onMasterJobOf(masterJobData, shipmentIds) > 0 });
  // Export cargo with no MRN is marked Loaded once it is said why (Council Outlay 19, C5).
  const [noMrn, setNoMrn] = useState<{ ids: string[]; jobNumbers: string[]; what: string; bulk: boolean; loadedColli: number | null } | null>(null);
  const asksMrn = (ids: string[], what: string, bulk: boolean, loadedColli: number | null) => {
    const jobNumbers = loadedWithoutMrn(box?.rows ?? [], ids);
    if (jobNumbers.length > 0) setNoMrn({ ids, jobNumbers, what, bulk, loadedColli });
    return jobNumbers.length > 0;
  };
  const setMark = async (shipmentIds: string[], state: LoadState, what: string, bulk = false) => {
    if (state === "short_shipped") return setShortShipping({ ids: shipmentIds, what, bulk });
    if (state === "loaded" && asksMrn(shipmentIds, what, bulk, null)) return;
    try {
      // Loaded from here is all of it: "Loaded in part" is said on its own.
      await markNow(shipmentIds, state, what, bulk, state === "loaded" ? { loadedColli: null } : {});
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
  };
  // The ticked ones: a cancelled one carries no mark, as its row says, and is named instead.
  const markTicked = (state: LoadState) => {
    const { ids, leftOut } = markTargets(ticked, linked);
    if (leftOut) message.warning(leftOut);
    if (ids.length > 0) void setMark(ids, state, ids.length === 1 ? "1 shipment" : `${ids.length} shipments`, true);
  };
  // What a link, a mark or a move did, and what it could not do: each of the second a warning that stays to be read (Owl Council 2, L4; Review R1-m5).
  const say = (words: { done: string; notes: readonly string[] }) => {
    message.success(words.done);
    for (const note of words.notes) message.warning(note);
  };
  const said = (result: Parameters<typeof moveWords>[0], toSailingId: string) => {
    const to = siblings.find((x) => x.id === toSailingId);
    say(moveWords(result, to ? sailingTitle(to) : ""));
  };
  // Once the sailing has left, Booked and In hub are a manager's (Test Council S1-06); the server judges the same.
  const { user } = useAuth();
  const allowedMarks = marksAllowed(sailing, canManageServices(user?.role));
  const [loadingPart, setLoadingPart] = useState<{ id: string; jobNumber: string; colli: number } | null>(null);
  // Where the colli that were not loaded went (Council Outlay 19, W4).
  const [resting, setResting] = useState<{ id: string; jobNumber: string; rest: interfaces.RestOfShipment } | null>(null);
  const sayRest = useSailingRest(sailing.id);
  const loadPartItem = {
    key: LOAD_PART,
    disabled: !allowedMarks.includes("loaded"),
    label: (
      <span>
        Loaded in part… <span className="text-[12px] text-slate-500">· Not all of its colli went in</span>
      </span>
    ),
  };
  const markItems = LOAD_STATES.map((state) => ({
    key: state,
    disabled: !allowedMarks.includes(state),
    label: (
      <span title={allowedMarks.includes(state) ? undefined : "The sailing has left: only managers and admins set a shipment back to this."}>
        {LOAD_STATE_LABEL[state]} <span className="text-[12px] text-slate-500">· {LOAD_STATE_HINT[state]}</span>
      </span>
    ),
  }));
  // In hub is our warehouse's word for export cargo it has a record of (Council Outlay 19, W3): then not offered by hand, nor Booked while it stands by that.
  const markItemsOf = (row: { hubFromWarehouse?: true; warehouse?: unknown } | undefined) =>
    serviceDirection !== "export" || !row?.warehouse
      ? markItems
      : markItems.map((item) =>
          item.key === "in_hub" || (item.key === "booked" && row.hubFromWarehouse)
            ? { ...item, disabled: true, label: <span title="The warehouse has a record of it: In hub is shown from there once the cargo is received.">{LOAD_STATE_LABEL[item.key]} <span className="text-[12px] text-slate-500">· From our warehouse</span></span> }
            : item,
        );
  // A shipment taken off meanwhile leaves the list: its tick goes with it.
  useEffect(() => {
    setTicked((prev) => (prev.every((id) => linked.some((s) => s.id === id)) ? prev : prev.filter((id) => linked.some((s) => s.id === id))));
  }, [linked]);
  // Not while the move or the removal is on its way: the ones it takes leave the list too.
  const bulkBusy = moveMany.isPending || unlinkMany.isPending;
  const bulkLeft = bulk && !bulkBusy ? leftMeanwhileWords(bulkOpened, linked) : null;
  const bulkCount = bulkBusy ? ticked.length || bulkOpened.length : ticked.length;
  const allTicked = shipments.length > 0 && ticked.length === shipments.length;
  const sortHead = (key: "weightKg" | "volumeCbm", label: string) => (
    <button
      type="button"
      className={`cursor-pointer border-0 bg-transparent p-0 font-[inherit] uppercase tracking-[inherit] text-inherit ${sortBy === key ? "!text-indigo-600" : ""}`}
      aria-pressed={sortBy === key}
      title={sortBy === key ? "Back to the list's own order" : "The biggest first"}
      onClick={() => setSortBy(sortBy === key ? null : key)}
    >
      {label}
      {sortBy === key ? " ↓" : ""}
    </button>
  );
  const { removed, isError: removedFailed, error: removedError, refetch: refetchRemoved } = useSailingRemoved(sailing.id);
  // The sailing's facts beside each shipment's own (Council Outlay 14, A3): what a copy would change, and a port that differs.
  const { facts, isLoading: factsLoading, isError: factsFailed, error: factsError, copy } = useSailingShipmentFacts(sailing.id);
  const factsOf = new Map(facts.map((f) => [f.shipmentId, f]));
  const toCopy = toCopyOf(facts).length;
  // Not read: then nothing is known to differ, which is not "nothing differs".
  const factsUnread = factsFailed ? `What the shipments hold could not be read - ${apiErrorMessage(factsError)}.` : null;
  const [copying, setCopying] = useState(false);
  const [listBusy, setListBusy] = useState(false);
  // The sailing's Master Job: the manifest is one list per container of it (Owl Council 2, L12 / C8).
  const { data: masterJobData, isError: masterJobFailed, refetch: refetchMasterJob } = useSailingMasterJob(sailing.id);
  // Made only once the Master Job's read has answered (Test Council S2-13): why not yet, or null.
  const manifestUnready = manifestNotReady({ answered: !!masterJobData, failed: masterJobFailed });
  // A house's manifest line: ready, or what it still lacks - read from the manifests themselves, so one split over containers is judged by its parts.
  const manifestOf = manifestMissingOf(box ? manifestsOf(sailing, serviceLabel, linked, box.rows, masterJobData?.masterJob ?? null, businessToday(), formatDate) : []);
  // The load list (A8) is made from what is on screen: the shipments' own fields and the box's figures.
  const makeList = async (kind: LoadListKind) => {
    if (!box) return;
    const unready = listUnready(kind, { answered: !!masterJobData, failed: masterJobFailed });
    if (unready) {
      message.error(`The manifest cannot be made yet: ${unready}. Try again in a moment.`);
      return;
    }
    const list = loadListOf(sailing, serviceLabel, linked, box.rows, businessToday(), formatDate);
    const manifests = kind.startsWith("manifest") ? manifestsOf(sailing, serviceLabel, linked, box.rows, masterJobData?.masterJob ?? null, businessToday(), formatDate) : [];
    setListBusy(true);
    try {
      let withFont = true;
      if (kind === "pdf") withFont = await downloadLoadListPdf(list);
      else if (kind === "csv") downloadCsv(`${loadListFileName(list.title)}.csv`, loadListCells(list));
      else if (kind === "manifestPdf") withFont = await downloadLoadListPdf(manifests, `${loadListFileName(`Manifest ${name}`)}.pdf`);
      else downloadCsv(`${loadListFileName(`Manifest ${name}`)}.csv`, manifestCells(manifests));
      const done = kind.startsWith("manifest") ? `Manifest ${name} downloaded (${manifests.length} ${manifests.length === 1 ? "list" : "lists"})` : `${list.title} downloaded`;
      if (withFont) message.success(done);
      else message.warning(`${done}. ${NO_FONT_WORDS}`);
    } catch {
      message.error(listFailedWords(kind));
    } finally {
      setListBusy(false);
    }
  };
  const message = useMessages();
  const [picking, setPicking] = useState(false);
  const [toRemove, setToRemove] = useState<ShipmentItem | null>(null);
  const name = sailingTitle(sailing);
  const closedHint =
    "The service is closed: nothing can be linked or removed until it is reopened.";

  return (
    <SectionCard
      title="Linked shipments"
      bodyClassName="p-0"
      extra={
        <>
          {linked.length > 0 && <CountChip count={Math.max(linkedTotal, linked.length)} />}
          {/* What goes out of a sailing and onto its shipments. */}
          <Dropdown
            trigger={["click"]}
            placement="bottomRight"
            disabled={!box || linked.length === 0}
            menu={{
              items: [
                { key: "pdf", label: "PDF" },
                { key: "csv", label: "Excel (CSV file)" },
                { type: "divider" },
                // One list per container of the Master Job, with its number, seal, Master B/L, House B/Ls, HS codes and prepaid / collect. Nothing is filed from the app.
                // Not until the Master Job is read (Test Council S2-13).
                { key: "manifestPdf", disabled: !!manifestUnready, label: manifestUnready ? `Manifest PDF - ${manifestUnready}` : "Manifest PDF (a list per container)" },
                { key: "manifestCsv", disabled: !!manifestUnready, label: manifestUnready ? `Manifest, Excel - ${manifestUnready}` : "Manifest, Excel (CSV file)" },
              ],
              onClick: ({ key }) => void makeList(key as LoadListKind),
            }}
          >
            <Button size="small" icon={<FileTextOutlined />} loading={listBusy}>
              Load list <DownOutlined className="text-[10px]" />
            </Button>
          </Dropdown>
          <Tooltip title={closed ? closedHint : factsUnread ?? (factsLoading ? "Reading what the shipments hold…" : "The sailing's vessel, voyage, departure, cut-off and the ETA worked out, written to its shipments after a preview")}>
            <Button size="small" icon={<CopyOutlined />} disabled={closed || linked.length === 0 || factsLoading || factsFailed} onClick={() => setCopying(true)}>
              Copy to shipments{toCopy > 0 ? ` (${toCopy})` : ""}
            </Button>
          </Tooltip>
          <Tooltip title={closed ? closedHint : "Link shipments"}>
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined className="text-[11px]" />}
              aria-label="Link shipments"
              disabled={closed}
              onClick={() => setPicking(true)}
              className={ADD_BTN}
            />
          </Tooltip>
        </>
      }
    >
      {/* The sailing has left and these still carry a status from before departure: listed to bring up to date (Council Outlay 14, C3). Nothing is changed for them. */}
      {behind.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-800" role="status">
          This sailing is {SAILING_STAGE_LABEL[stageOf(sailing)].toLowerCase()}, but {behind.length === 1 ? "1 shipment still has" : `${behind.length} shipments still have`} a status from before departure:{" "}
          {behind.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ", "}
              <Link href={`/shipments/${s.id}`} className={`${LINK} font-semibold`}>
                {s.jobNumber}
              </Link>
            </span>
          ))}
          .{" "}
          {closed ? (
            "Open each to set its status."
          ) : (
            <button
              type="button"
              className={`${LINK} cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold`}
              onClick={() => {
                narrow(null, "");
                setTicked(behind.map((s) => s.id));
              }}
            >
              Tick {behind.length === 1 ? "it" : "them"} to set the status
            </button>
          )}
        </div>
      )}
      <ConfirmBookings linked={justLinked} onDone={() => setJustLinked(null)} />
      {/* Cargo left behind is still on a sailing that has left: its customers are not on "sailed", and it waits to be moved on. */}
      {leftBehind.length > 0 && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-[13px] text-red-700" role="status">
          {leftBehind.length === 1 ? "1 shipment was" : `${leftBehind.length} shipments were`} left behind (Short-shipped) and {leftBehind.length === 1 ? "is" : "are"} still on this sailing:{" "}
          {leftBehind.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ", "}
              <Link href={`/shipments/${s.id}`} className={`${LINK} font-semibold`}>
                {s.jobNumber}
              </Link>
            </span>
          ))}
          . Move {leftBehind.length === 1 ? "it" : "them"} to a sailing still to come; {leftBehind.length === 1 ? "it is" : "they are"} not counted in this box or its Earnings.
        </div>
      )}
      {/* The comparison with the sailing was not read: no "differs" mark below means nothing then. */}
      {factsUnread && linked.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-800" role="alert">
          {factsUnread} Which shipments differ from the sailing is not shown until it can be.
        </div>
      )}
      {/* The box was not read: a dash stands for each mark then, never "Booked". */}
      {!box && boxFailed && linked.length > 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-800" role="alert">
          The box could not be read: where each shipment stands in it and how full it is are not shown until it can be.{" "}
          <Button size="small" onClick={() => void refetchBox()}>
            Try again
          </Button>
        </div>
      )}
      {/* Which of them to look at: where each stands in the box, with how many, and a search. */}
      {linked.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-100 px-4 py-2">
          {box && <PillTabs tabs={insideTabs(box.rows, inside)} active={inside ?? "all"} onChange={(key) => narrow(key === "all" || key === inside ? null : key, search)} />}
          <Input
            size="small"
            className="!ml-auto !w-[240px] max-w-full"
            placeholder="Number, customer, shipper…"
            aria-label="Search the linked shipments"
            prefix={<SearchOutlined className="text-slate-400" />}
            value={search}
            onChange={(e) => narrow(inside, e.target.value)}
            allowClear
          />
        </div>
      )}
      {/* What is ticked, and what can be done with it together. */}
      {ticked.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-indigo-100 bg-indigo-50/60 px-4 py-2" role="status">
          <span className="text-[13px] font-medium text-slate-800">{ticked.length === 1 ? "1 shipment ticked" : `${ticked.length} shipments ticked`}</span>
          <Tooltip title={closed ? closedHint : rollHint}>
            <Button size="small" type="primary" disabled={closed || !next} onClick={() => openBulk("roll")}>
              {next ? `Roll to ${sailingTitle(next)}` : "Roll to next sailing"}
            </Button>
          </Tooltip>
          {nextLate && <span className="text-[12px] font-medium text-amber-700">{nextLate}</span>}
          <Button size="small" disabled={closed} onClick={() => openBulk("move")}>
            Move to another sailing
          </Button>
          <Dropdown trigger={["click"]} disabled={closed} menu={{ items: markItems, onClick: ({ key }) => markTicked(key as LoadState) }}>
            <Button size="small" loading={mark.isPending}>
              Mark as <DownOutlined className="text-[10px]" />
            </Button>
          </Dropdown>
          <Button size="small" disabled={closed} onClick={() => setSettingStatus(true)}>
            Set status
          </Button>
          <Button size="small" danger disabled={closed} onClick={() => openBulk("remove")}>
            Remove from sailing
          </Button>
          <button type="button" className={`${LINK} cursor-pointer border-0 bg-transparent p-0 text-[12px]`} onClick={() => setTicked([])}>
            Untick all
          </button>
        </div>
      )}
      {/* Relative: a hidden heading text (sr-only) is placed by it, and stays inside its scrolling, never widening the page (COL-2622). */}
      <div className="relative px-4 py-3 overflow-x-auto">
        <table className={`w-full ${["min-w-[1110px]", "min-w-[1240px]", "min-w-[1280px]", "min-w-[1410px]"][(warehouseShown ? 1 : 0) + (customsShown ? 2 : 0)]} table-fixed border-collapse`}>
          <thead>
            <tr>
              <th className={`${TH} w-10`}>
                <Checkbox
                  aria-label={narrowed ? "Tick all shipments shown" : "Tick all linked shipments"}
                  checked={allTicked}
                  indeterminate={ticked.length > 0 && !allTicked}
                  disabled={closed || shipments.length === 0}
                  onChange={(e) => setTicked(e.target.checked ? shipments.map((s) => s.id) : [])}
                />
              </th>
              <th className={`${TH} w-[210px]`}>Internal Reference</th>
              <th className={TH}>Customer</th>
              <th className={TH}>Shipper</th>
              <th className={TH}>Consignee</th>
              <th className={`${TH} w-[150px]`}>Status</th>
              <th className={`${TH} w-[130px]`}>
                <Tooltip title={'Where it stands in the box, marked by hand. A sailing is set to Departed once every shipment is Loaded or Short-shipped, and "sailed" lists the Loaded ones.'}>
                  <span>In the box</span>
                </Tooltip>
              </th>
              {warehouseShown && (
                <th className={`${TH} w-[130px]`}>
                  <Tooltip title="Where the cargo stands in our own warehouse, read from the warehouse's gate record. Nothing is changed from here.">
                    <span>Warehouse</span>
                  </Tooltip>
                </th>
              )}
              {customsShown && (
                <th className={`${TH} w-[170px]`}>
                  <Tooltip title="The customs status, MRN and T1 customs office, as they stand on the shipment. Nothing is changed from here.">
                    <span>Customs</span>
                  </Tooltip>
                </th>
              )}
              <th className={`${TH} w-[70px] text-right`}>Colli</th>
              <th className={`${TH} w-[110px] text-right`}>{sortHead("weightKg", "Weight (kg)")}</th>
              <th className={`${TH} w-[110px] text-right`}>{sortHead("volumeCbm", "Volume (cbm)")}</th>
              <th className={`${TH} w-12`}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shipments.map((s) => {
              const part = partOf.get(s.id);
              const { colli, weightKg, volumeCbm } = part ?? boxCargoOf(s);
              const isTicked = ticked.includes(s.id);
              // How the shipment differs from its sailing: a port (never copied), or what a copy would change.
              const fact = factsOf.get(s.id);
              const differs = fact ? differsWords(fact) : "";
              const otherService = notThisServiceWords(s, { serviceName, mode: serviceMode, direction: serviceDirection });
              return (
              <tr key={s.id} className={`${part && !part.counted ? "[&>td]:!text-slate-400" : ""} ${isTicked ? "bg-indigo-50/60" : ""}`}>
                <td className={TD}>
                  <Checkbox
                    aria-label={`Tick ${s.jobNumber}`}
                    checked={isTicked}
                    disabled={closed}
                    onChange={(e) => setTicked((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)))}
                  />
                </td>
                <td className={TD}>
                  {/* The marks wrap under the number, never cut: "DG since linked" is one to be seen. */}
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                    <Link href={`/shipments/${s.id}`} className={`${REF} ${LINK} font-semibold`}>
                      {s.jobNumber}
                    </Link>
                    {/* Manifest ready, or what it still lacks (Owl Council 2, L12) - for the counted shipments in the box. */}
                    {manifestOf.has(s.jobNumber) && (
                      <Tooltip title={manifestOf.get(s.jobNumber)!.length ? `Manifest: missing ${manifestOf.get(s.jobNumber)!.join(", ")}` : "Manifest ready: House B/L, parties, cargo, HS code, prepaid / collect and figures are there"}>
                        <span
                          className={`rounded px-1 py-0.5 text-[10px] font-semibold ${manifestOf.get(s.jobNumber)!.length ? "bg-slate-100 text-slate-600" : "bg-emerald-100 text-emerald-700"}`}
                          role="note"
                        >
                          {manifestOf.get(s.jobNumber)!.length ? `manifest: ${manifestOf.get(s.jobNumber)!.length} missing` : "manifest ready"}
                        </span>
                      </Tooltip>
                    )}
                    {differs && (
                      <Tooltip title={differs}>
                        <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-700" role="note" aria-label={`Differs from the sailing: ${differs}`}>
                          differs
                        </span>
                      </Tooltip>
                    )}
                    {/* Its Service Name or kind was changed after it was linked: linking would refuse it now. A mark only, it stays. */}
                    {otherService && (
                      <Tooltip title={otherService}>
                        <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-700" role="note" aria-label={otherService}>
                          not this service
                        </span>
                      </Tooltip>
                    )}
                    {/* Dangerous goods now, and not on the day it was linked (Owl Council 2, C10): the box was planned without it. */}
                    {part?.dangerousSinceLinked && isAboard(part) && (
                      <Tooltip title="Dangerous goods now, but not on the day it was linked. Check that the box and the service take it.">
                        <span className="rounded bg-red-100 px-1 py-0.5 text-[10px] font-semibold text-red-700" role="note" aria-label="Dangerous goods declared after it was linked">
                          DG since linked
                        </span>
                      </Tooltip>
                    )}
                    {/* Dangerous goods with their facts (Council Outlay 19, C4): without UN number and class a manager closes the box; the papers are a warning. */}
                    {part?.dangerousUnnamed && isAboard(part) && (
                      <Tooltip title="Dangerous goods with no UN number or no class on the cargo lines. Until both are there, only a manager closes the sailing for cargo.">
                        <span className="rounded bg-red-100 px-1 py-0.5 text-[10px] font-semibold text-red-700" role="note" aria-label="Dangerous goods without UN number and class">
                          DG: UN, class missing
                        </span>
                      </Tooltip>
                    )}
                    {safetyPapersWords(part?.safetyPapersMissing) && part && isAboard(part) && (
                      <Tooltip title={`Dangerous goods, ${safetyPapersWords(part.safetyPapersMissing)}`}>
                        <span className="rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-700" role="note" aria-label={`Dangerous goods, ${safetyPapersWords(part.safetyPapersMissing)}`}>
                          DG papers missing
                        </span>
                      </Tooltip>
                    )}
                    {/* Linked after the sailing was closed for cargo: the reason given then (Council Outlay 14, C3). */}
                    {part?.lateReason && (
                      <Tooltip title={`Linked after the sailing was closed for cargo: ${part.lateReason}`}>
                        <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] font-semibold text-slate-600" role="note" aria-label={`Linked late: ${part.lateReason}`}>
                          late
                        </span>
                      </Tooltip>
                    )}
                  </div>
                  {part?.declared && (
                    <span className="block text-[11px] text-slate-500" role="note">
                      {countedText(part.declared)}
                    </span>
                  )}
                  {/* Its cargo is not what it was on the day it was linked (Council Outlay 14, C4): more is amber, less is quiet. */}
                  {sinceLinkedWords(part?.sinceLinked) && (
                    <span className={`block text-[11px] font-medium ${(part!.sinceLinked!.weightKg > 0 || part!.sinceLinked!.volumeCbm > 0) ? "text-amber-700" : "text-slate-500"}`} role="note">
                      {sinceLinkedWords(part?.sinceLinked)}
                    </span>
                  )}
                </td>
                <td className={`${TD} truncate`}>{cell(s.customer)}</td>
                <td className={`${TD} truncate`}>{cell(s.shipper)}</td>
                <td className={`${TD} truncate`}>{cell(s.consignee)}</td>
                <td className={`${TD} truncate ${behind.some((b) => b.id === s.id) ? "font-medium !text-amber-700" : ""}`}>{cell(s.status)}</td>
                <td className={TD}>
                  {/* A cancelled shipment is in no box: it carries no mark. Nor is one shown while the box is not read: it is not known. */}
                  {!part || !part.counted ? (
                    EMPTY_CELL
                  ) : (
                    <>
                    <Dropdown trigger={["click"]} disabled={closed} menu={{ items: canLoadPart(colli) ? [...markItemsOf(part), loadPartItem] : markItemsOf(part), selectedKeys: [loadStateOf(part)], onClick: ({ key }) => (key === LOAD_PART ? setLoadingPart({ id: s.id, jobNumber: s.jobNumber, colli }) : void setMark([s.id], key as LoadState, s.jobNumber)) }}>
                      <button type="button" className="cursor-pointer border-0 bg-transparent p-0 disabled:cursor-default" disabled={closed} aria-label={`${s.jobNumber} is ${LOAD_STATE_LABEL[loadStateOf(part)]} in the box. Change the mark`}>
                        <Pill tone={LOAD_STATE_TONE[loadStateOf(part)]}>
                          {LOAD_STATE_LABEL[loadStateOf(part)]}
                          {!closed && <DownOutlined className="text-[9px]" />}
                        </Pill>
                      </button>
                    </Dropdown>
                      {part.hubFromWarehouse && loadStateOf(part) === "in_hub" && <span className="block text-[11px] text-slate-500">from our warehouse</span>}
                      {part.loadNote && <span className="block text-[11px] text-slate-600 [overflow-wrap:anywhere]">{part.loadNote}</span>}
                      {part.rest && (
                        <button
                          type="button"
                          className={`block cursor-pointer border-0 bg-transparent p-0 text-left text-[11px] underline decoration-dotted underline-offset-2 [overflow-wrap:anywhere] disabled:cursor-default disabled:no-underline ${restLine(part.rest).open ? "font-semibold text-amber-700" : "text-slate-600"}`}
                          disabled={closed}
                          aria-label={`${s.jobNumber}: ${restLine(part.rest).text}`}
                          onClick={() => setResting({ id: s.id, jobNumber: s.jobNumber, rest: part.rest! })}
                        >
                          {restLine(part.rest).text}
                        </button>
                      )}
                    </>
                  )}
                </td>
                {/* Read-only, from the warehouse (Owl Council 2, T14): expected, at the gate, received, short, released. */}
                {warehouseShown && <td className={TD}>{warehouseCell(part?.warehouse ?? undefined, { weightKg: part?.declared?.weightKg ?? weightKg, volumeCbm: part?.declared?.volumeCbm ?? volumeCbm, totalKg: Number(shipmentDeclaredFigures(s).grossWeight) || 0 })}</td>}
                {customsShown && (
                  <td className={TD}>
                    <CustomsCell customs={part?.customs} exportMrn={part && isAboard(part) ? part.exportMrn : undefined} />
                  </td>
                )}
                {/* A figure that is missing is a dash, never a 0. */}
                <td className={`${TD} text-right tabular-nums`}>{colli > 0 ? colli.toLocaleString("en-US") : EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{weightKg > 0 ? tableKg(weightKg) : EMPTY_CELL}</td>
                <td className={`${TD} text-right tabular-nums`}>{volumeCbm > 0 ? tableCbm(volumeCbm) : EMPTY_CELL}</td>
                <td className={`${TD} text-center`}>
                  <Dropdown
                    trigger={["click"]}
                    placement="bottomRight"
                    menu={{
                      items: [
                        {
                          key: "move",
                          disabled: closed,
                          icon: <SwapOutlined />,
                          label: closed ? <span title={closedHint}>Move to another sailing</span> : "Move to another sailing",
                        },
                        {
                          key: "remove",
                          danger: !closed,
                          disabled: closed,
                          icon: <DisconnectOutlined />,
                          label: closed ? (
                            <span title={closedHint}>Remove from sailing</span>
                          ) : (
                            "Remove from sailing"
                          ),
                        },
                      ],
                      onClick: ({ key }) => (key === "move" ? setToMove(s) : setToRemove(s)),
                    }}
                  >
                    <Button
                      type="text"
                      size="small"
                      icon={
                        <EllipsisOutlined className="text-[22px] [&_svg]:stroke-current [&_svg]:stroke-[40]" />
                      }
                      aria-label={`Actions for ${s.jobNumber}`}
                    />
                  </Dropdown>
                </td>
              </tr>
              );
            })}
          </tbody>
          {box && linked.length > 0 && (
            <tfoot>
              <tr>
                <td className={TD_TOTAL} colSpan={6}>
                  {narrowed ? "Total of the whole box" : "Total"}{leftOutWords(box) ? ` (${leftOutWords(box)})` : ""}
                </td>
                <td className={`${TD_TOTAL} font-normal text-slate-500`}>{marks}</td>
                {warehouseShown && <td className={TD_TOTAL} />}
                {customsShown && <td className={TD_TOTAL} />}
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{box.totals.colli.toLocaleString("en-US")}</td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{tableKg(box.totals.weightKg)}</td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{tableCbm(box.totals.volumeCbm)}</td>
                <td className={TD_TOTAL} />
              </tr>
            </tfoot>
          )}
        </table>
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Spin />
          </div>
        ) : isError ? (
          // The reason and a way to try again, as Link shipments gives them (COL-2726).
          <div className={EMPTY_STATE}>
            Could not load the linked shipments - {apiErrorMessage(linkedError)}.{" "}
            <Button size="small" onClick={() => void refetchLinked()}>
              Retry
            </Button>
          </div>
        ) : (
          shipments.length === 0 &&
          (linked.length === 0 ? (
            <div className={EMPTY_STATE}>No shipments linked yet.</div>
          ) : (
            <div className={EMPTY_STATE} role="status">
              None of the {linked.length} linked shipments is shown.{" "}
              <Button size="small" onClick={() => narrow(null, "")}>
                Show all
              </Button>
            </div>
          ))
        )}
        {/* The list endpoint's maximum: the newest ones only, while the total row and the box count them all. */}
        {linkedTotal > linked.length && linked.length > 0 && (
          <p className={`${HINT} m-0 mt-2`}>
            The newest {linked.length} of {linkedTotal} linked shipments are listed here. {box ? "The total and Box utilization count them all." : "Box utilization counts them all."}
          </p>
        )}
      </div>

      {/* What was taken off this sailing: who did it, when and why. Not read, it says so: never as if nothing was taken off. */}
      {removedFailed && (
        <div className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-[13px] text-amber-800" role="alert">
          What was taken off this sailing could not be read - {apiErrorMessage(removedError)}.{" "}
          <Button size="small" onClick={() => void refetchRemoved()}>
            Try again
          </Button>
        </div>
      )}
      {removed.length > 0 && (
        <details className="border-t border-slate-100 px-4 py-3">
          <summary className="cursor-pointer text-[13px] font-medium text-slate-700">Taken off this sailing {removedCountWords(removed.length)}</summary>
          <div className="mt-2">
            <TakenOffList removed={removed} />
          </div>
        </details>
      )}

      {/* Off an Open sailing with one click; off one closed for cargo or gone only with the reason (Owl Council 2, C11). */}
      <RemoveFromSailingModal
        open={!!toRemove}
        onClose={() => setToRemove(null)}
        sailing={sailing}
        shipmentIds={toRemove ? [toRemove.id] : []}
        what={toRemove?.jobNumber ?? ""}
        removing={unlink.isPending}
        onRemove={async (reason, leaveMasterJob) => {
          if (!toRemove) return;
          const answer = await unlink.mutateAsync({ shipmentId: toRemove.id, reason, leaveMasterJob });
          message.success(`${toRemove.jobNumber} removed from ${name}${answer.leftMasterJob ? " and its Master Job" : ""}`);
          for (const note of answer.notes ?? []) message.warning(note);
        }}
      />
      {/* Short-shipped while on the sailing's Master Job: off it too, unless unticked (Test Council S1-01). */}
      <ShortShippedModal
        open={!!shortShipping}
        onClose={() => setShortShipping(null)}
        what={shortShipping?.what ?? ""}
        several={(shortShipping?.ids.length ?? 0) > 1}
        // The number is null while the Master Job's read has not answered: the dialog then says they may be on it.
        masterJob={
          shortShipping && asksFirst(masterJobData, shortShipping.ids)
            ? { number: masterJobData ? (masterJobData.masterJob?.mczNumber ?? "") : null, failed: masterJobFailed, on: { count: onMasterJobOf(masterJobData, shortShipping.ids), of: shortShipping.ids.length } }
            : null
        }
        hint="It stands beside the mark. The service's handling agent reads it too, on its own shipments."
        marking={mark.isPending}
        onMark={async (said, leaveMasterJob) => {
          if (!shortShipping) return;
          try {
            await markNow(shortShipping.ids, "short_shipped", shortShipping.what, shortShipping.bulk, { shortReason: said.reason, shortNote: said.note, leaveMasterJob });
          } catch (err) {
            // Refused because one is on a Master Job this page did not know of: it is read again, and the dialog asks about it.
            await refetchMasterJob();
            throw err;
          }
        }}
      />
      <RestModal
        shipment={resting}
        onClose={() => setResting(null)}
        sailing={sailing}
        saving={sayRest.isPending}
        onSay={async (said) => {
          if (!resting) return;
          await sayRest.mutateAsync({ shipmentId: resting.id, ...said });
          message.success(said.decision ? `${resting.jobNumber}: where the rest went is saved` : `${resting.jobNumber}: the rest is open again`);
        }}
      />
      <LoadedPartModal
        shipment={loadingPart}
        onClose={() => setLoadingPart(null)}
        marking={mark.isPending}
        onMark={async (loadedColli) => {
          if (loadingPart && !asksMrn([loadingPart.id], loadingPart.jobNumber, false, loadedColli)) await markNow([loadingPart.id], "loaded", loadingPart.jobNumber, false, { loadedColli });
        }}
      />
      <NoMrnModal
        jobNumbers={noMrn?.jobNumbers ?? []}
        onClose={() => setNoMrn(null)}
        marking={mark.isPending}
        onMark={async (noMrnReason) => {
          if (noMrn) await markNow(noMrn.ids, "loaded", noMrn.what, noMrn.bulk, { loadedColli: noMrn.loadedColli, noMrnReason });
        }}
      />
      <MoveShipmentModal
        open={!!toMove}
        onClose={() => setToMove(null)}
        sailing={sailing}
        shipment={toMove}
        cargo={cargoOf(toMove ? [toMove] : [])}
        moving={move.isPending}
        onMove={async (toSailingId, reason, options) => {
          if (!toMove) return;
          said(await move.mutateAsync({ shipmentId: toMove.id, toSailingId, reason, ...options }), toSailingId);
        }}
      />
      {/* The ticked ones together: rolled to the next sailing, moved to a picked one, or taken off - all or none. */}
      <MoveShipmentModal
        open={bulk === "move" || bulk === "roll"}
        onClose={() => setBulk(null)}
        sailing={sailing}
        shipment={null}
        several={bulkCount}
        leftMeanwhile={bulkLeft}
        cargo={cargoOf(linked.filter((s) => ticked.includes(s.id)))}
        initialTo={bulk === "roll" ? (next?.id ?? null) : null}
        moving={moveMany.isPending}
        onMove={async (toSailingId, reason, options) => {
          said(await moveMany.mutateAsync({ shipmentIds: ticked, toSailingId, reason, ...options }), toSailingId);
          setTicked([]);
          setBulkOpened([]);
        }}
      />
      <RemoveFromSailingModal
        open={bulk === "remove"}
        onClose={() => setBulk(null)}
        sailing={sailing}
        shipmentIds={ticked}
        what={bulkCount === 1 ? "1 shipment" : `${bulkCount} shipments`}
        several={bulkCount > 1}
        leftMeanwhile={bulkLeft}
        removing={unlinkMany.isPending}
        onRemove={async (reason, leaveMasterJob) => {
          const answer = await unlinkMany.mutateAsync({ shipmentIds: ticked, reason, leaveMasterJob });
          message.success(`${linkedCount(answer.removed)} removed from ${name}${answer.leftMasterJob ? ` · ${answer.leftMasterJob} taken off the Master Job` : ""}`);
          for (const note of answer.notes ?? []) message.warning(note);
          setTicked([]);
          setBulkOpened([]);
        }}
      />
      <CopyToShipmentsModal
        open={copying}
        onClose={() => setCopying(false)}
        sailingName={name}
        facts={facts}
        copying={copy.isPending}
        onCopy={async (ids) => {
          const result = await copy.mutateAsync(ids);
          // Nothing written, as when a colleague copied them first: no success.
          if (result.refused.length === 0 && result.copied === 0) message.warning(copyResultWords(result));
          else if (result.refused.length === 0) message.success(copyResultWords(result));
          return result;
        }}
      />
      <LinkSailingShipmentsModal
        open={picking}
        cutoff={cutoffWarning(cutoffState(sailing.cutoffDate, businessToday(), sailing.cutoffTime) === "passed", cutoffText(sailing.cutoffDate, sailing.cutoffTime, formatDate))}
        sailingName={name}
        serviceName={serviceName}
        serviceMode={serviceMode}
        serviceDirection={serviceDirection}
        box={box}
        boxFailed={boxFailed}
        onClose={() => setPicking(false)}
        lateStage={closedWords(sailing) || null}
        hasLeft={stageHasLeft(sailing)}
        onLink={async (ids, reason, loadState, said) => {
          const answer = await link.mutateAsync({ shipmentIds: ids, reason, loadState, shortReason: said?.reason, shortNote: said?.note });
          say(linkWords(answer, ids.length, name));
          if (!stageHasLeft(sailing)) setJustLinked({ sailingId: sailing.id, sailingName: name, shipmentIds: ids });
          if (answer.differs?.length) setDiffering({ sailingId: sailing.id, sailingName: name, shipmentIds: answer.differs });
        }}
      />
      <LinkedDiffersModal linked={differing} onClose={() => setDiffering(null)} />
      <SetStatusModal open={settingStatus} onClose={() => setSettingStatus(false)} sailingId={sailing.id} direction={serviceDirection} shipmentIds={ticked} onDone={() => setTicked([])} />
    </SectionCard>
  );
}

/**
 * Link shipments: the service's own shipments (its Service Name) on no sailing yet, searched on the
 * server, ticked and linked together. A tick stays through a new search.
 */
function LinkSailingShipmentsModal({
  open,
  sailingName,
  serviceName,
  serviceMode,
  serviceDirection,
  box,
  boxFailed,
  cutoff,
  lateStage,
  hasLeft,
  onClose,
  onLink,
}: {
  open: boolean;
  /** The sailing has left: linking asks whether the shipments sailed on it (Test Council S1-07). */
  hasLeft: boolean;
  /** The sailing is closed for cargo, at a later stage or past its cut-off, in words ("closed for cargo"): linking then asks why. Null while it takes cargo. */
  lateStage: string | null;
  /** The remark when the sailing's cut-off has passed; null otherwise. */
  cutoff: string | null;
  sailingName: string;
  serviceName: string;
  serviceMode: string;
  serviceDirection: string;
  /** The box as it stands, to warn before a link would overfill it; null while it is read. */
  box: BoxUtilization | null;
  /** That read failed: whether the shipments fit is then said not to be known. */
  boxFailed: boolean;
  onClose: () => void;
  onLink: (shipmentIds: string[], reason?: string, loadState?: "loaded" | "short_shipped", said?: Said) => Promise<void>;
}) {
  const message = useMessages();
  const [query, setQuery] = useState("");
  const [reason, setReason] = useState("");
  // On a sailing that has left, whether these shipments sailed on it: a link then starts Loaded or Short-shipped, so it
  // is on "Sailed", its customer is told and it gets the departure date - not left "Booked" for ever (Test Council S1-07).
  const [sailed, setSailed] = useState<"loaded" | "short_shipped" | null>(null);
  const [said, setSaid] = useState<Said>(NOTHING_SAID);
  const [selected, setSelected] = useState<string[]>([]);
  // What each ticked shipment would add to the box, kept by id: a tick stays through a new search. With its
  // job number and its parties' screening as read when it was ticked (Test Council S2-Q2).
  const [cargoOf, setCargoOf] = useState<Record<string, { weightKg: number; volumeCbm: number; odd: string | null; jobNumber: string; screening: ShipmentScreening | null }>>({});
  const [linking, setLinking] = useState(false);
  const search = useDebounced(query, 300);
  const focus = useFocusOnOpen<InputRef>();
  const results = useSailingCandidates(serviceName, search, open);
  const candidates = results.candidates;
  // The parties' sanctions screening beside each shipment offered, before it goes in the box (Test Council S2-Q2): carried on the list itself.
  const screeningOf = new Map(candidates.flatMap((s) => (s.screening ? [[s.id, s.screening] as const] : [])));
  const toggle = (s: ShipmentItem) => {
    setSelected((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]));
    // What the box will count of it: its Dimensions lines first, then its typed totals.
    const { weightKg, volumeCbm } = boxCargoOf(s);
    setCargoOf((prev) => ({ ...prev, [s.id]: { weightKg, volumeCbm, odd: oddInBox(serviceMode, s, serviceDirection), jobNumber: s.jobNumber, screening: s.screening ?? null } }));
  };
  // A warning only: the overflow is the user's decision. Of those that can be linked - said to be short-shipped, they take no room.
  const warning = box && sailed !== "short_shipped" ? overfillWarning(box, linkedCargo(selected.map((id) => cargoOf[id]))) : null;
  // A shipment of another kind than the box is for (another mode, a container of its own) is not linked: the server refuses it (K3).
  const odd = oddWarning(selected.flatMap((id) => cargoOf[id]?.odd ?? []));
  // A ticked shipment carrying a party that matched in screening, or a screening not read: said, the decision is the user's (Test Council S2-Q2).
  const ticked = tickedScreenings(selected, screeningOf, cargoOf);
  // In a box closed for cargo a party that matched is a manager's (Council Outlay 19, C8); one that has left asks of the Loaded ones only.
  const { user } = useAuth();
  const managersOnly = lateStage !== null && (!hasLeft || sailed === "loaded") && !canManageServices(user?.role);
  const held = managersOnly && ticked.some((t) => (t.screening?.hits ?? 0) > 0);
  const screeningWarning = linkScreeningWarning(ticked, tickedScreeningRead(ticked), managersOnly);

  const close = () => {
    setQuery("");
    setSelected([]);
    setCargoOf({});
    setReason("");
    setSailed(null);
    setSaid(NOTHING_SAID);
    onClose();
  };
  const handleLink = async () => {
    if (selected.length === 0 || linking) return;
    setLinking(true);
    try {
      await onLink(selected, lateStage ? reason.trim() : undefined, hasLeft && sailed ? sailed : undefined, hasLeft && sailed === "short_shipped" ? said : undefined);
      close();
    } catch (err) {
      const refusal = apiErrorMessage(err);
      message.error(`Linking the shipments failed: ${refusal}`);
      // Somebody may have linked one meanwhile: the list is read again, and a shipment no longer free loses its tick.
      const { data } = await results.refetch();
      if (data) setSelected((prev) => stillToLink(prev, candidates, data.data ?? [], refusal, (id) => cargoOf[id]?.jobNumber));
    } finally {
      setLinking(false);
    }
  };

  return (
    <Modal
      open={open}
      title={<span className={MODAL_TITLE}>Link shipments to {sailingName}</span>}
      // Not while it links: they would be linked all the same, and its end would close the dialog opened again meanwhile (CO31-1515).
      onCancel={() => !linking && close()}
      afterOpenChange={focus.afterOpenChange}
      // Room for the table's 800 px beside the dialog's padding and a scrollbar: its last heading was cut.
      width={880}
      destroyOnHidden
      footer={
        <div className="flex justify-between items-center gap-3">
          <span className={HINT}>{linkedCount(selected.length)} selected</span>
          <Space>
            <Button onClick={close} disabled={linking}>
              Cancel
            </Button>
            <Button
              type="primary"
              disabled={selected.length === 0 || selected.length > LINK_AT_ONCE_MAX || odd !== null || held || (lateStage !== null && !reason.trim()) || (hasLeft && (sailed === null || (sailed === "short_shipped" && reasonMissing(said) !== null)))}
              loading={linking}
              onClick={handleLink}
            >
              {selected.length ? `Link ${selected.length}` : "Link"}
            </Button>
          </Space>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <p className={`m-0 ${HINT}`}>
          The {serviceName} shipments that are on no sailing yet, without the cancelled ones. A shipment
          sits in one box at a time.
        </p>
        <Input
          ref={focus.ref}
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder="Search job number, customer, shipper, consignee, Port of Loading, Port of Discharge…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search shipments"
        />
        {/* Closed for cargo or later (Council Outlay 14, C3): the shipment still goes on, with the reason kept on its row. */}
        {lateStage && (
          <label className="flex flex-col gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <span className="text-[13px] font-medium text-amber-800">This sailing is {lateStage}. Say why these shipments still go on it.</span>
            <Input.TextArea aria-label="Why the shipments still go on this sailing" rows={2} maxLength={300} placeholder="e.g. Carrier accepted late cargo" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
        {hasLeft && (
          <div className="flex flex-col gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
            <span className="text-[13px] font-medium text-amber-800">This sailing has left. Did these shipments sail on it?</span>
            <Radio.Group value={sailed} onChange={(e) => setSailed(e.target.value)} aria-label="Did these shipments sail on it">
              <Radio value="loaded">Yes, loaded</Radio>
              <Radio value="short_shipped">No, short-shipped</Radio>
            </Radio.Group>
            {sailed === "short_shipped" && <ReasonFields id="link-short-shipped" reasons={SHORT_REASONS} said={said} set={setSaid} label="Why they were left behind" />}
          </div>
        )}
        {screeningWarning && (
          <p
            className={`m-0 flex items-start gap-2 rounded-lg border px-3 py-2 text-[13px] ${screeningWarning.tone === "red" ? "border-red-200 bg-red-50 text-red-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}
            role="status"
          >
            <WarningOutlined className="mt-0.5" aria-hidden />
            <span>{screeningWarning.text}</span>
          </p>
        )}
        {[tooManyWords(selected.length), cutoff, roomUnknownWords(box, boxFailed), warning, odd].map(
          (text) =>
            text && (
              <p key={text} className="m-0 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
                <WarningOutlined className="mt-0.5" aria-hidden />
                <span>{text}</span>
              </p>
            ),
        )}
        <div className="relative max-h-[420px] overflow-auto scroll-pt-9 rounded-lg border border-slate-200">
          <table className="w-full min-w-[800px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={`${PICK_TH} w-10 !pl-3`}>
                  <span className="sr-only">Selected</span>
                </th>
                <th className={`${PICK_TH} w-[172px]`}>Internal Reference</th>
                <th className={PICK_TH}>Customer</th>
                <th className={`${PICK_TH} w-[150px]`}>Route</th>
                <th className={`${PICK_TH} w-[96px]`}>ETD</th>
                <th className={`${PICK_TH} w-[100px] text-right`}>Weight (kg)</th>
                <th className={`${PICK_TH} w-[110px] !pr-3 text-right`}>Volume (cbm)</th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {candidates.map((s) => {
                const isChecked = selected.includes(s.id);
                // The ports by their codes ("CNSHA → DEHAM"), in full on hover.
                const route = [s.pol, s.pod]
                  .filter(Boolean)
                  .map((p) => placeCodeOf(p) ?? p)
                  .join(" → ");
                const party = s.customer || s.shipper || s.consignee;
                // As the box will count it: its Dimensions lines first, then its typed totals.
                const cargo = boxCargoOf(s);
                // Red for a party that matched in screening, amber for one not screened (Test Council S2-Q2).
                const mark = s.screening ? shipmentScreeningMarks(s.screening, s.screening.read).known : null;
                return (
                  <tr
                    key={s.id}
                    onClick={() => toggle(s)}
                    className={`cursor-pointer transition-colors ${isChecked ? "bg-indigo-50/70" : "hover:bg-slate-50"}`}
                  >
                    <td
                      className={`${TD} !pl-3`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!(e.target as Element).closest(".ant-checkbox-wrapper")) toggle(s);
                      }}
                    >
                      <Checkbox
                        checked={isChecked}
                        onChange={() => toggle(s)}
                        aria-label={`Link ${s.jobNumber}`}
                      />
                    </td>
                    <td className={`${TD} truncate`}>
                      <span className={`${REF} font-semibold text-slate-900`}>{s.jobNumber}</span>
                      {mark && (
                        <span className={`block truncate text-[11px] font-medium ${mark.tone === "red" ? "text-red-600" : "text-amber-700"}`} title={mark.detail}>
                          {mark.text}
                        </span>
                      )}
                    </td>
                    <td
                      className={`${TD} truncate ${!s.customer && party ? "!text-slate-400" : ""}`}
                      title={[party, oddInBox(serviceMode, s, serviceDirection)].filter(Boolean).join(" · ") || undefined}
                    >
                      {/* The odd-in-box mark on a line of its own, as the job's mark: behind a long name it was cut off (COL-2565). */}
                      <span className="block truncate">{party || EMPTY_CELL}</span>
                      {oddInBox(serviceMode, s, serviceDirection) && <span className="block truncate text-[11px] font-medium text-amber-700">{oddInBox(serviceMode, s, serviceDirection)}</span>}
                    </td>
                    <td
                      className={`${TD} truncate tabular-nums`}
                      title={[s.pol, s.pod].filter(Boolean).join(" → ") || undefined}
                    >
                      {route || EMPTY_CELL}
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums`}>
                      {formatDate(s.estimatedDeparture) || EMPTY_CELL}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>{cargo.weightKg > 0 ? tableKg(cargo.weightKg) : EMPTY_CELL}</td>
                    <td className={`${TD} text-right tabular-nums !pr-3`}>{cargo.volumeCbm > 0 ? tableCbm(cargo.volumeCbm) : EMPTY_CELL}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {results.isLoading ? (
            <div className="flex justify-center py-8">
              <Spin />
            </div>
          ) : results.isError ? (
            <div className={EMPTY_STATE}>
              Could not search the shipments - {apiErrorMessage(results.error)}.{" "}
              <Button size="small" onClick={() => void results.refetch()}>
                Retry
              </Button>
            </div>
          ) : (
            candidates.length === 0 && (
              <div className={EMPTY_STATE}>
                {search
                  ? "No shipments match the search."
                  : `No ${serviceName} shipments are left to link: each is on a sailing already.`}
              </div>
            )
          )}
        </div>
      </div>
    </Modal>
  );
}

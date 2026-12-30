"use client";

import { useState, useMemo } from "react";
import { Alert, Modal, Button, Input, Checkbox, Radio, Space, Spin } from "antd";
import { LockOutlined, SearchOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { useDebounced } from "@/hooks/useDebounced";
import { useReadShipment } from "@/hooks/useShipment";
import { useShipmentPicker } from "@/hooks/useShipmentPicker";
import type { ShipmentItem } from "@/hooks/useShipments";
import { useCreateMasterJob, useLinkShipments, useMasterJobs } from "@/hooks/useMasterJobs";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { compareMczNumbers, matchesMczSearch, newMczLetters, sameMczNumber } from "@/lib/mcz";
import { answerLost, confirmedNotChosen, notLinked, refusedForGood, untickedNote, type NotLinked } from "@/lib/masterJobLink";
import { Badge } from "@/components/Badge";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LinkCancelledConfirm } from "@/components/LinkCancelledConfirm";
import { LinkShortShippedConfirm } from "@/components/LinkShortShippedConfirm";
import { MoreShipments } from "@/components/MoreShipments";
import { Pill } from "@/components/Pill";
import { PillTabs } from "@/components/SectionCard";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate } from "@/lib/date";
import { placeCodeOf } from "@/lib/places";
import { canChangeShipmentDetails } from "@/lib/shipmentEditRule";
import { kindFits, loadTypesOf, masterJobKindOf, masterJobModeKindOf, modeKey, shipmentFits, shipmentModeFits } from "@/lib/masterJobKind";
import { isCancelled, loadTypeLabel } from "@/lib/enums";
import { kindShipments, masterJobModeOf } from "@/app/master-jobs/_lib/masterJobWords";
import { EMPTY_STATE, HINT, LABEL_TEXT, MODAL_TITLE, REF, TD } from "@/styles/ui";

/* The app's table look (Container Details, Linked shipments): column titles over a slate-200 rule
   that stays put while the rows scroll, rows split by thin slate-100 lines (none under the last row:
   the frame closes it). z-10 keeps the head over antd's checkbox inputs (z-index 1), so a row
   scrolled under it can't be ticked through it. */
const TH = `sticky top-0 z-10 bg-white px-2 py-2 text-left align-bottom whitespace-nowrap ${LABEL_TEXT} border-b border-slate-200`;

/** What a shipment the user may not link says (the server refuses it: lib/shipmentEditRule). */
export const LINK_REFUSED_HINT = "Only the user in its Handled By or Holiday Cover, or a manager, can link it to a master job";

/**
 * The shipments the dialog lists. Those chosen in the grid, when it was opened with them, and nobody
 * else: searching is for picking more. Otherwise every shipment that is one (a CZQ number is a
 * quote's), narrowed by the search.
 */
export function shipmentsOffered<T extends Pick<ShipmentItem, "id" | "jobNumber" | "shipper" | "consignee"> & { customer?: string | null }>(
  shipments: T[],
  search: string,
  onlyIds?: readonly string[],
): T[] {
  const list = shipments.filter((s) => s.jobNumber && !s.jobNumber.startsWith("CZQ"));
  if (onlyIds) return list.filter((s) => onlyIds.includes(s.id));
  if (!search) return list;
  const q = search.toLowerCase();
  return list.filter((s) => [s.jobNumber, s.customer ?? "", s.shipper, s.consignee].some((text) => text.toLowerCase().includes(q)));
}

/**
 * The shipments a link goes to: those ticked that the user may link, among the `known` ones - a quote's
 * number, or a shipment the dialog has not read, is not linked unseen.
 */
export function chosenIds(selected: Iterable<string>, lockedIds: ReadonlySet<string>, known: readonly { id: string }[]): string[] {
  const shown = new Set(known.map((s) => s.id));
  return Array.from(selected).filter((id) => shown.has(id) && !lockedIds.has(id));
}

/**
 * Those ticked as the dialog opens: the ones it is opened for, but no cancelled one - the user ticks it by hand
 * (the owner's decision, 24 Dec 2026). One cancelled later, with the dialog open, stays ticked and is asked about.
 */
export function tickedAtOpening(ids: readonly string[], given: readonly { id: string; status?: string | null }[]): string[] {
  return ids.filter((id) => !isCancelled(given.find((s) => s.id === id)?.status));
}

/**
 * Each of these shipments once, as it was saved last: the search may still hold one from an earlier opening, older than
 * the list the dialog was opened from. Of two alike the first stands.
 */
export function newestOfEach<T extends { id: string; updatedAt: string }>(rows: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    const held = byId.get(row.id);
    if (!held || row.updatedAt > held.updatedAt) byId.set(row.id, row);
  }
  return [...byId.values()];
}

/** The Load Types the ticked shipments have, each named as their own freight mode names it: an air Full Load is a Single Shipment. */
export function loadTypeNames(shipments: readonly { loadType?: string | null; freightMode?: string | null }[]): string[] {
  return loadTypesOf(shipments).map((kind) => loadTypeLabel(kind, shipments.find((s) => loadTypesOf([s])[0]?.toLowerCase() === kind.toLowerCase())?.freightMode));
}

/** "1 shipment", "3 shipments". */
export const linkedCount = (n: number) => `${n} shipment${n === 1 ? "" : "s"}`;

interface MasterJobDialogProps {
  open: boolean;
  onClose: () => void;
  /** Those it is opened for, as their page has them: known also when no search here would find them. */
  shipments: ShipmentItem[];
  initialSelectedIds?: string[];
  /** Only the shipments of initialSelectedIds are listed: chosen in the grid, none can be added here. */
  limitToSelected?: boolean;
}

export const MasterJobDialog = ({ open, onClose, shipments: given, initialSelectedIds, limitToSelected = false }: MasterJobDialogProps) => {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [selectedExistingMCZ, setSelectedExistingMCZ] = useState("");
  // The rows it was opened for and those ticked here, as they were then: a tick stays when a new search, or the
  // page's own list read again (one cancelled meanwhile leaves a filtered list), no longer has the row.
  const [tickedRows, setTickedRows] = useState<ShipmentItem[]>([]);
  // Narrows the master jobs to link to: a company has too many to scroll through for the one wanted.
  const [mczSearch, setMczSearch] = useState("");

  // Each opening starts afresh, with the shipments it is opened for ticked. Only an opening: the
  // caller may hand a new list of the same ids on every render (a refetch when the window gets the
  // focus), which must not take away what the user ticked meanwhile.
  const [isLinking, setIsLinking] = useState(false);
  // The one made here, until the list of master jobs is read with it.
  const [made, setMade] = useState<{ id: string; mczNumber: string } | null>(null);
  const [askCancelled, setAskCancelled] = useState<NotLinked["shipments"] | null>(null);
  // Those that did not sail in the master job's container, as the server names them; `cancelled`: what was said yes to before.
  const [askShortShipped, setAskShortShipped] = useState<{ shipments: NotLinked["shipments"]; cancelled: NotLinked["shipments"] } | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(new Set(tickedAtOpening(initialSelectedIds ?? [], given)));
      setTickedRows(given.filter((s) => initialSelectedIds?.includes(s.id)));
      setMade(null);
      setAskCancelled(null);
      setAskShortShipped(null);
      setSearch("");
      setMode("new");
      setSelectedExistingMCZ("");
      setMczSearch("");
    }
  }

  // Searched on the server over every shipment, unless the grid's choice is all there is to list.
  const onlyIds = limitToSelected ? initialSelectedIds : undefined;
  const picker = useShipmentPicker(useDebounced(search.trim(), 300), { enabled: open && !onlyIds });
  // Every shipment the dialog knows of.
  const shipments = useMemo(() => newestOfEach([...given, ...picker.rows, ...tickedRows]), [picker.rows, given, tickedRows]);

  // A shipment whose details the user may not change cannot be linked by them either: shown, not picked.
  const { user } = useAuth();
  const lockedIds = useMemo(() => new Set(shipments.filter((s) => !canChangeShipmentDetails(user, s)).map((s) => s.id)), [shipments, user]);

  const { masterJobs, isError: masterJobsFailed } = useMasterJobs({ shown: open });
  // The master jobs there are, with their shipment counts.
  const existingMCZs = useMemo(
    () => masterJobs.map((m) => [m.mczNumber, m.shipmentCount] as const).sort(([a], [b]) => compareMczNumbers(a, b)),
    [masterJobs],
  );

  // A shipment goes only on a master job of its filling (lib/masterJobKind): each master job's is its
  // Load Type, else - a plain MCZ - that of the shipments on it: all of them, as the server lists their Load
  // Types with the master job (n32), not only those loaded here.
  const kindByMcz = useMemo(() => {
    const houses = new Map<string, { loadType?: string | null }[]>();
    for (const s of shipments) if (s.masterJobMczNumber) houses.set(s.masterJobMczNumber, [...(houses.get(s.masterJobMczNumber) ?? []), s]);
    const kinds = new Map<string, string | "mixed" | null>();
    for (const [mcz, on] of houses) kinds.set(mcz, masterJobKindOf(null, on));
    for (const m of masterJobs) {
      const on = [...(houses.get(m.mczNumber) ?? []), ...(m.houseLoadTypes ?? []).map((loadType) => ({ loadType }))];
      kinds.set(m.mczNumber, masterJobKindOf(m.loadType, on));
    }
    return kinds;
  }, [shipments, masterJobs]);
  // Each master job named by its own mode (n31): its Freight Mode, else its shipments' one.
  const modeByMcz = useMemo(() => new Map(masterJobs.map((m) => [m.mczNumber, masterJobModeOf(m)])), [masterJobs]);
  const selectedKind = mode === "existing" && selectedExistingMCZ ? (kindByMcz.get(selectedExistingMCZ) ?? null) : null;
  // ... and only of its freight mode (owner decision, 9 Dec 2026): its Freight Mode, else that of its shipments.
  const freightByMcz = useMemo(() => {
    const houses = new Map<string, { freightMode?: string | null }[]>();
    for (const s of shipments) if (s.masterJobMczNumber && !isCancelled(s.status)) houses.set(s.masterJobMczNumber, [...(houses.get(s.masterJobMczNumber) ?? []), s]);
    const modes = new Map<string, string | "mixed" | null>();
    for (const [mcz, on] of houses) modes.set(mcz, masterJobModeKindOf(null, on));
    // By all its going shipments, not only those loaded here - and never by a cancelled one's mode, as the server links (group run 10 Dec).
    for (const m of masterJobs) modes.set(m.mczNumber, masterJobModeKindOf(m.freightMode, [...(houses.get(m.mczNumber) ?? []), ...(m.houseGoingModes ?? []).map((freightMode) => ({ freightMode }))]));
    return modes;
  }, [shipments, masterJobs]);
  const selectedFreight = mode === "existing" && selectedExistingMCZ ? (freightByMcz.get(selectedExistingMCZ) ?? null) : null;

  // The one the dialog was opened for stands first, unless the search is for another.
  const filteredShipments = useMemo(() => {
    if (onlyIds) return shipmentsOffered(shipments, "", onlyIds);
    const own = shipmentsOffered(shipments.filter((s) => initialSelectedIds?.includes(s.id)), search.trim());
    const newest = new Map(shipments.map((s) => [s.id, s]));
    return [...own, ...picker.rows.filter((s) => !own.some((o) => o.id === s.id)).map((s) => newest.get(s.id) ?? s)];
  }, [shipments, search, onlyIds, initialSelectedIds, picker.rows]);
  // Shipments of another filling than the master job picked are shown, not linked - also while a search hides them.
  const misfitIds = useMemo(() => new Set(shipments.filter((s) => !shipmentFits(selectedKind, s) || !shipmentModeFits(selectedFreight, s)).map((s) => s.id)), [shipments, selectedKind, selectedFreight]);
  const blockedIds = useMemo(() => new Set([...lockedIds, ...misfitIds]), [lockedIds, misfitIds]);
  // What is listed is what goes, when the grid chose them.
  const chosen = chosenIds(selected, blockedIds, onlyIds ? filteredShipments : shipments);
  const chosenShipments = shipments.filter((s) => chosen.includes(s.id));
  const chosenKinds = useMemo(() => loadTypesOf(shipments.filter((s) => chosen.includes(s.id))), [shipments, chosen]);
  const activeMCZ = mode === "existing" ? selectedExistingMCZ : "";
  // Load Types are named by freight mode, as every other screen does: an air Full Load reads "Single Shipment".
  const chosenMode = chosenShipments[0]?.freightMode ?? null;
  const kindLabel = (kind: string | null | undefined, mcz?: string) => loadTypeLabel(kind, (mcz && modeByMcz.get(mcz)) || chosenMode);
  // Shipments of two fillings, or of two freight modes, never go on one master job together.
  const chosenModes = useMemo(() => [...new Set(shipments.filter((s) => chosen.includes(s.id)).map((s) => modeKey(s.freightMode)).filter(Boolean))], [shipments, chosen]);
  const mixed = chosenKinds.length > 1 || chosenModes.length > 1;
  // The master jobs to link to: those of the chosen shipments' filling, and those with none yet.
  const offeredMCZs = useMemo(
    () => existingMCZs.filter(([mcz]) => matchesMczSearch(mcz, mczSearch) && (mcz === selectedExistingMCZ || (kindFits(kindByMcz.get(mcz) ?? null, chosenKinds) && chosenModes.every((m) => shipmentModeFits(freightByMcz.get(mcz) ?? null, { freightMode: m }))))),
    [existingMCZs, mczSearch, selectedExistingMCZ, kindByMcz, chosenKinds, freightByMcz, chosenModes],
  );

  const toggleShipment = (s: ShipmentItem) => {
    if (blockedIds.has(s.id) || isLinking) return;
    const on = chosen.includes(s.id);
    setSelected((prev) => (on ? new Set([...prev].filter((id) => id !== s.id)) : new Set(prev).add(s.id)));
    setTickedRows((prev) => (on ? prev : [...prev.filter((t) => t.id !== s.id), s]));
  };

  const toast = useToast();
  const queryClient = useQueryClient();
  const createMasterJob = useCreateMasterJob();
  const linkShipments = useLinkShipments();
  const readShipment = useReadShipment();

  // Refused or not answered, for the create or the link: a deleted shipment, or one a colleague took over, is unticked.
  const sayRefused = (what: string, err: unknown) => {
    const gone = refusedForGood(err);
    setSelected((prev) => new Set([...prev].filter((id) => !gone.includes(id))));
    // Read again by themselves: one ticked under an earlier search is in no list that is, and as it was then it would be refused each time.
    for (const { id } of notLinked(err)?.shipments ?? []) {
      void readShipment(id).then((now) => now && now !== "gone" && setTickedRows((prev) => [...prev, now]));
    }
    toast.error(`${what}: ${apiErrorMessage(err)}${untickedNote(gone.length)}`);
  };

  // A master job made here that got no shipment (the link after it was refused) is named, not left behind unsaid.
  const leave = (linkedTo?: string) => {
    if (made && made.id !== linkedTo) toast.warning(`${made.mczNumber} was created, but no shipment was linked to it`);
    onClose();
  };

  // `confirmed`: the cancelled ones the user said yes to; `shortShipped`: those that did not sail in the container.
  const handleConfirm = async (confirmed: NotLinked["shipments"] = [], shortShipped: NotLinked["shipments"] = []) => {
    if (isLinking) return;
    setAskShortShipped(null);
    const dropped = confirmedNotChosen(confirmed, chosen) ?? confirmedNotChosen(shortShipped, chosen);
    if (dropped) {
      setAskCancelled(null);
      return toast.error(dropped);
    }
    if (chosen.length === 0 || mixed) return setAskCancelled(null);
    const cancelled = chosenShipments.filter((s) => isCancelled(s.status));
    if (cancelled.some((s) => !confirmed.some((c) => c.id === s.id))) return setAskCancelled(cancelled);
    // With what the user said yes to goes the master job each is shown on: one a colleague moved meanwhile is not taken off that one unseen.
    const confirmation = {
      expected: chosenShipments.map((s) => ({ shipmentId: s.id, masterJobId: s.masterJobId })),
      ...(confirmed.length > 0 ? { cancelledConfirmed: true } : {}),
    };
    setAskCancelled(null);
    setIsLinking(true);
    try {
      // A new master job is created once, under the number the server hands out, and the shipments are
      // then linked to it. It starts with what the chosen shipments all agree on, read on the server
      // (User Council O10), not blank.
      let target = mode === "existing" ? [...masterJobs, ...(made ? [made] : [])].find((m) => sameMczNumber(m.mczNumber, selectedExistingMCZ)) : undefined;
      if (mode === "new") {
        try {
          target = (await createMasterJob.mutateAsync({ fromShipmentIds: chosen, ...confirmation })).masterJob;
        } catch (err) {
          // One cancelled since it was listed is asked about before anything is made.
          const refusal = notLinked(err);
          if (refusal?.reason === "cancelled") return setAskCancelled(refusal.shipments);
          if (!answerLost(err)) return sayRefused("The master job could not be created", err);
          // It may be there all the same: read again, it is among those to link to.
          void queryClient.invalidateQueries({ queryKey: ["master-jobs"], exact: true });
          return toast.error(`It is not known whether the master job was created: ${apiErrorMessage(err)}. Look under Link to existing before you create it again.`);
        }
        // Created once: a retry after the link was refused links to this one, not to a second new one.
        setMode("existing");
        setSelectedExistingMCZ(target.mczNumber);
        setMade(target);
      }
      if (!target) return toast.error(`${selectedExistingMCZ} is no longer there: choose another master job`);
      try {
        await linkShipments.mutateAsync({ masterJobId: target.id, shipmentIds: chosen, ...confirmation, ...(shortShipped.length > 0 ? { confirmShortShipped: true } : {}) });
      } catch (err) {
        const refusal = notLinked(err);
        if (refusal?.reason === "cancelled") return setAskCancelled(refusal.shipments);
        if (refusal?.reason === "short_shipped") return setAskShortShipped({ shipments: refusal.shipments, cancelled: confirmed });
        return sayRefused(`Nothing was linked to ${target.mczNumber}`, err);
      }
      toast.success(`Linked ${linkedCount(chosen.length)} to ${target.mczNumber}`);
      leave(target.id);
    } finally {
      setIsLinking(false);
    }
  };

  // Under way it can't be called off, so the dialog stays until the server answered.
  const handleClose = () => {
    if (!isLinking) leave();
  };

  return (
    <>
    <Modal
      title={<span className={MODAL_TITLE}>Master Job</span>}
      open={open}
      onCancel={handleClose}
      // A click beside it would throw the ticks away, those of the list too.
      maskClosable={false}
      width={880}
      destroyOnHidden
      footer={
        <div className="flex flex-wrap justify-between items-center gap-3">
          <span className={HINT}>{linkedCount(chosen.length)} selected</span>
          <Space>
            <Button onClick={handleClose} disabled={isLinking}>Cancel</Button>
            <Button
              type="primary"
              disabled={chosen.length === 0 || isLinking || mixed || (mode === "existing" && !selectedExistingMCZ)}
              loading={isLinking}
              onClick={() => void handleConfirm()}
            >
              {mode === "new" ? "Create master job" : activeMCZ ? `Link to ${activeMCZ}` : "Link"}
            </Button>
          </Space>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        {masterJobsFailed && (
          <Alert
            type="error"
            showIcon
            message="Could not load the master jobs: those there are may be missing here."
            action={
              <Button size="small" onClick={() => void queryClient.invalidateQueries({ queryKey: ["master-jobs"], exact: true })}>
                Retry
              </Button>
            }
          />
        )}
        {/* Create a new master job, or link to one there is: the app's sub-tabs (only once there are some). */}
        {existingMCZs.length > 0 && (
          <PillTabs
            tabs={[
              { key: "new", label: "Create new" },
              { key: "existing", label: "Link to existing" },
            ]}
            active={mode}
            onChange={setMode}
          />
        )}
        {/* Not the number itself: only the server knows the next one, as that of a deleted master job is not given again. */}
        {mode === "new" && (
          <p className={`m-0 ${HINT}`}>
            The new master job gets its number, <span className={REF}>MCZ{newMczLetters(chosenShipments.map((s) => s.loadType))}…</span>, when it is created.
          </p>
        )}

        {mode === "existing" && existingMCZs.length > 0 && (
          <>
            {/* Found by its number typed with its letters or without (mcz00000007 → MCZCONSOL00000007), as in the main search. */}
            <Input
              prefix={<SearchOutlined className="text-slate-400" />}
              placeholder="Search master job number…"
              value={mczSearch}
              onChange={(e) => setMczSearch(e.target.value)}
              allowClear
              aria-label="Search master jobs"
            />
            {/* The master jobs to link to, one row each, as the shipments below. */}
            <div className="max-h-[156px] overflow-y-auto rounded-lg border border-slate-200">
              <Radio.Group value={selectedExistingMCZ} onChange={(e) => setSelectedExistingMCZ(e.target.value)} className="!flex flex-col w-full">
                {offeredMCZs.map(([mcz, count], i) => {
                  const on = selectedExistingMCZ === mcz;
                  return (
                    <Radio
                      key={mcz}
                      value={mcz}
                      className={`!m-0 !flex items-center w-full px-3 py-2 transition-colors ${i < offeredMCZs.length - 1 ? "border-b border-slate-100" : ""} ${
                        on ? "bg-indigo-50/70" : "hover:bg-slate-50"
                      }`}
                    >
                      <span className={`${REF} text-[13px] font-semibold text-slate-900`}>{mcz}</span>
                      <span className={`${HINT} ml-2`}>
                        {linkedCount(count)}
                        {kindByMcz.get(mcz) === "mixed" ? " · mixed Load Types" : kindByMcz.get(mcz) ? ` · ${kindLabel(kindByMcz.get(mcz), mcz)}` : ""}
                      </span>
                    </Radio>
                  );
                })}
              </Radio.Group>
              {offeredMCZs.length === 0 && (
                <div className={EMPTY_STATE}>{chosenKinds.length === 1 ? `No master job for ${kindShipments(kindLabel(chosenKinds[0]))} matches.` : "No master job matches the search."}</div>
              )}
            </div>
            {chosenKinds.length === 1 && <p className={`m-0 ${HINT}`}>Only master jobs for {kindShipments(kindLabel(chosenKinds[0]))} are listed, and those with no Load Type yet.</p>}
          </>
        )}

        {mixed && (
          <p role="alert" className="m-0 text-[13px] text-red-600">
            {chosenKinds.length > 1
              ? `The ticked shipments are of different Load Types (${loadTypeNames(chosenShipments).join(", ")}): a master job takes shipments of one Load Type only.`
              : "The ticked shipments go by different freight modes: a master job takes shipments of one freight mode only."}
          </p>
        )}

        {/* Search, to pick more: not when the shipments were chosen in the grid. */}
        {!limitToSelected && (
          <Input
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Search job number, customer, shipper, consignee…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            allowClear
            aria-label="Search shipments"
          />
        )}

        {/* The shipments to link, in the app's table look; a click anywhere on a row ticks it.
            scroll-pt-9: a box reached from the keyboard stops below the sticky head, focus ring and all.
            relative: the box holds its own sr-only head and boxes, which otherwise widen the page. */}
        <div className="relative max-h-[360px] overflow-auto scroll-pt-9 rounded-lg border border-slate-200">
          {/* Fixed columns, so the table fits the dialog: a long customer is cut short (in full on hover).
              Internal Reference fits the longest reference, CZPROJECT00000023. */}
          <table className="w-full min-w-[780px] table-fixed border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={`${TH} w-10 !pl-3`}>
                  <span className="sr-only">Selected</span>
                </th>
                <th className={`${TH} w-[172px]`}>Internal Reference</th>
                <th className={TH}>Customer</th>
                <th className={`${TH} w-[150px]`}>Route</th>
                <th className={`${TH} w-[96px]`}>ETD</th>
                <th className={`${TH} w-[184px] !pr-3`}>Master Job</th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>td]:border-b-0">
              {filteredShipments.map((s) => {
                const misfit = !lockedIds.has(s.id) && misfitIds.has(s.id);
                const locked = lockedIds.has(s.id) || misfit;
                const lockReason = !misfit
                  ? LINK_REFUSED_HINT
                  : !shipmentModeFits(selectedFreight, s)
                    ? selectedFreight === "mixed"
                      ? `${selectedExistingMCZ} already holds shipments of different freight modes: it takes no more until those that don't belong are taken off`
                      : `${s.jobNumber} is ${s.freightMode}: ${selectedExistingMCZ} takes ${selectedFreight} shipments only`
                  : selectedKind === "mixed"
                    ? `${selectedExistingMCZ} already holds shipments of different Load Types: it takes no more until those that don't belong are taken off`
                    : `${s.jobNumber} is ${loadTypeLabel(s.loadType, s.freightMode)}: ${selectedExistingMCZ} takes ${kindShipments(loadTypeLabel(selectedKind, modeByMcz.get(selectedExistingMCZ) || s.freightMode))} only`;
                const isChecked = chosen.includes(s.id);
                // The ports by their codes ("CNSGH → DEHAM"), in full on hover.
                const route = [s.pol, s.pod].filter(Boolean).map((p) => placeCodeOf(p) ?? p).join(" → ");
                const routeInFull = [s.pol, s.pod].filter(Boolean).join(" → ");
                const etd = formatDate(s.estimatedDeparture);
                // A shipment with no customer yet is named by its shipper, else its consignee, muted (the colour
                // is the cell's own, so a cut-off name's "…" is muted too); the hover says which it is.
                const party = s.customer || s.shipper || s.consignee;
                const partyTitle = s.customer || (s.shipper ? `Shipper: ${s.shipper}` : s.consignee ? `Consignee: ${s.consignee}` : undefined);
                // On a locked row the hover gives what a cell cuts short or names in a customer's place, then
                // why the row is locked, so the reason shows wherever you point.
                const lockedTitle = (own?: string) => [own, lockReason].filter(Boolean).join("\n");
                return (
                  <tr
                    key={s.id}
                    onClick={() => toggleShipment(s)}
                    title={locked ? lockReason : undefined}
                    aria-disabled={locked || undefined}
                    className={`transition-colors ${locked ? "cursor-not-allowed text-slate-400" : isChecked ? "cursor-pointer bg-indigo-50/70" : "cursor-pointer hover:bg-slate-50"}`}
                  >
                    {/* The box ticks it by itself (and from the keyboard), so its clicks don't also reach the row;
                        a click beside it in the cell ticks it as the rest of the row does. */}
                    <td
                      className={`${TD} !pl-3`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!(e.target as Element).closest(".ant-checkbox-wrapper")) toggleShipment(s);
                      }}
                    >
                      {/* A shipment the user may not link has a lock where its box would be, a 16px block centred
                          as the box is; the row says why. */}
                      {locked ? (
                        <span className="flex h-4 w-4 items-center justify-center text-[13px] text-slate-400">
                          <LockOutlined aria-label={misfit ? "Another Load Type or freight mode" : "Not yours to link"} />
                        </span>
                      ) : (
                        <Checkbox checked={isChecked} onChange={() => toggleShipment(s)} aria-label={`Link ${s.jobNumber}`} />
                      )}
                    </td>
                    {/* A locked row's hover always ends with why it is locked. */}
                    <td className={`${TD} truncate`} title={locked ? undefined : s.jobNumber}>
                      <span className={`${REF} font-semibold ${locked ? "text-slate-400" : "text-slate-900"}`}>{s.jobNumber}</span>
                      {isCancelled(s.status) && (
                        <span className="block">
                          <Pill tone="slate">Cancelled</Pill>
                        </span>
                      )}
                    </td>
                    <td className={`${TD} truncate ${locked || (!s.customer && party) ? "!text-slate-400" : ""}`} title={locked ? lockedTitle(partyTitle) : partyTitle}>
                      {party || EMPTY_CELL}
                    </td>
                    <td className={`${TD} truncate tabular-nums ${locked ? "!text-slate-400" : ""}`} title={locked ? lockedTitle(routeInFull) : routeInFull || undefined}>
                      {route || EMPTY_CELL}
                    </td>
                    <td className={`${TD} whitespace-nowrap tabular-nums ${locked ? "!text-slate-400" : ""}`}>{etd || EMPTY_CELL}</td>
                    <td className={`${TD} whitespace-nowrap !pr-3`}>
                      {s.masterJobMczNumber ? (
                        <Badge
                          tone={locked ? "" : "a"}
                          className={`${REF} ${locked ? "!text-slate-400" : ""}`}
                          title={locked || s.masterJobMczNumber === activeMCZ ? undefined : `Linking takes it off ${s.masterJobMczNumber}`}
                        >
                          {s.masterJobMczNumber}
                        </Badge>
                      ) : (
                        EMPTY_CELL
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!onlyIds && picker.isLoading ? (
            <div className="flex justify-center py-8">
              <Spin />
            </div>
          ) : !onlyIds && picker.isError && picker.rows.length === 0 ? (
            // A search that failed says so: it found nothing only because it was not answered.
            <div className={EMPTY_STATE}>
              Could not search the shipments - {apiErrorMessage(picker.error)}.{" "}
              <Button size="small" onClick={picker.retry}>
                Retry
              </Button>
            </div>
          ) : (
            filteredShipments.length === 0 && <div className={EMPTY_STATE}>{search ? "No shipments match the search." : "No shipments found."}</div>
          )}
          {!onlyIds && picker.rows.length > 0 && <MoreShipments picker={picker} />}
        </div>
      </div>
    </Modal>
    <LinkCancelledConfirm
      jobNumbers={askCancelled?.map((s) => s.jobNumber) ?? null}
      target={mode === "existing" ? activeMCZ : "the new master job"}
      onClose={() => setAskCancelled(null)}
      onConfirm={() => void handleConfirm(askCancelled ?? [])}
    />
    <LinkShortShippedConfirm
      jobNumbers={askShortShipped?.shipments.map((s) => s.jobNumber) ?? null}
      target={activeMCZ}
      onClose={() => setAskShortShipped(null)}
      onConfirm={() => void handleConfirm(askShortShipped?.cancelled, askShortShipped?.shipments)}
    />
    </>
  );
};

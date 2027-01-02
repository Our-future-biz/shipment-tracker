"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Alert, Checkbox, Segmented, Select, Spin, Tooltip } from "antd";
import { useMessages } from "@/lib/toast";
import { CopyOutlined, DeleteOutlined, LoadingOutlined, PlusOutlined, WarningOutlined } from "@ant-design/icons";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { chargeLabel, chargeOptions } from "@/lib/chargeCodes";
import { ambiguousFigure, amountFilledIn, amountInBox, money, normaliseAmount } from "@/lib/money";
import { useLatestRates } from "@/lib/fx";
import { isDetailsManager } from "@/lib/shipmentEditRule";
import { splitWeightWords } from "@/lib/splitWeight";
import { eurTotal, type EurTotal } from "../_lib/eurTotal";
import { mawbGap, mawbGapText } from "../_lib/mawbWeight";
import { masterJobModeOf } from "../_lib/masterJobWords";
import { mayCarry, outWords, splitStatus, unevenSplit } from "../_lib/splitWords";
import { hasSaved, lineTotal, noteOwnSave, sendOverLost, wasOf, withOwnSaves, type OwnSaves } from "../_lib/costLine";
import { containerChoices, housesInContainer } from "../_lib/lineContainer";
import { CopyEstimates } from "./CopyEstimates";
import { CostInput } from "./CostInput";
import { CostVendorCell } from "./CostVendorCell";
import { MasterJobResultCard } from "./MasterJobResultCard";
import { TariffEstimatesDrawer } from "./TariffEstimates";
import { freightKindOf } from "@/lib/freightKind";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ProfitVsEstimate } from "@/components/ProfitVsEstimate";
import { SearchSelect } from "@/components/SearchSelect";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { CATEGORY_SELECT, FIELD, WARNING_BANNER, WARNING_ICON, WARNING_TEXT, notAnAmount, onlyNumbers } from "@/components/costFields";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { BTN, BTN_BAR, BTN_PRIMARY, BTN_SM, CARD, EMPTY_STATE, HINT, ICON_BTN_DANGER, ICON_BTN_GHOST, LABEL_TEXT, LINK, REF, TD_TOTAL, TH } from "@/styles/ui";
import { LOCKED_CONTROL, LOCKED_INPUT, OPEN_ROW_ATTR, lockOnEnter, openOnKey, useOpenRow } from "../_lib/rowLock";
import { useAuth } from "@/lib/auth/AuthContext";
import { answerLost, writeOrLookAgain } from "@/lib/masterJobLink";
import { uuid } from "@/lib/uuid";
import { useColumnWidths } from "@/hooks/useColumnWidths";
import { MASTER_JOB_COSTS_WRITE_KEY } from "@/hooks/useMasterJobs";
import { masterJobCostsKey, refreshAfterMasterJobCosts } from "@/hooks/useProcessMasterJobSplit";
import { formatDate } from "@/lib/date";
import { apInvoiceHref, invoiceAlsoOnText } from "@/lib/accountsPayable";
import { doubleClickGuard } from "@/lib/swallowSecondClick";
import { ResizableTh } from "@/components/ResizableTh";

type View = interfaces.MasterJobCostsView;
type Line = interfaces.MasterJobCostItem;
type Patch = Omit<controllers.UpdateMasterJobCostRequest, "was">;
/** A line as the screen showed it, and when that was loaded: what a save of it is judged on. */
type Shown = { line: Line; at: number };
type Change = { shown: Shown; patch: Patch };

/** The lines' container for the whole master job, in the picker. */
const WHOLE = "";

/** A save of a field typed or picked, not of a tick: nothing else on the tab is greyed for it. */
const isFieldSave = (sent: unknown) => {
  const patch = (sent as Partial<Change> | undefined)?.patch;
  return !!patch && patch.inSplit === undefined && patch.chargeOn === undefined && patch.excludedShipmentIds === undefined;
};

/* The shipment Costs Breakdown's table look: 6px cells, the app's column heads at that padding,
   a thick line between the estimate and the real cost, and a grey totals row. */
// overflow-hidden: a column dragged narrow (ResizableTh) clips its field instead of running into the next one.
const CELL = "px-[6px] py-[6px] border-b border-slate-100 align-middle text-[13px] text-slate-700 overflow-hidden";
/* Category stays in sight while the table is moved sideways, so the row is known: from 1024 px, as a narrower screen has no
   room for it, and only up to STAYS_MAX wide, if the user dragged it wider. The scroll padding brings a field reached by
   Tab out from under it. */
const CATEGORY = "w-[208px] min-w-[208px] max-w-[208px]";
const STAYS = "lg:!sticky lg:left-0 lg:z-[1] bg-white print:!static";
const STAYS_MAX = 208;
const ROOM_FOR_FOCUS = "scroll-pl-2 scroll-pr-6 lg:scroll-pl-[216px]";
/* On paper every column fits the page's width: the page is printed lying (the costs-landscape mark, globals.css), and
   where the browser keeps it standing the table is smaller. A ticked box prints as ticked. */
const PRINTED = "print:[zoom:0.4] print:landscape:[zoom:0.6] [print-color-adjust:exact]";
const HEAD = `${TH} !px-[6px] overflow-hidden text-ellipsis`;
const SPLIT_LINE = "border-l-[3px] border-l-slate-900";
const FOOT_LINE = "border-t-2 border-slate-200";
const FOOT_LABEL = `px-[6px] py-2 ${FOOT_LINE} ${LABEL_TEXT}`;
/** The label stays in sight while the table is moved sideways, as the Category above it does. */
const FOOT_STAYS = "sticky left-[6px] inline-block print:!static";
const FOOT = `${TD_TOTAL} !px-[6px] text-right tabular-nums`;
/** The currency under a total, in the Cur column. */
const FOOT_UNIT = `px-[6px] py-2 ${FOOT_LINE} ${HINT}`;
/** "No buying costs yet — add the first one": a link-like button. */
const ADD_FIRST_BTN = `${LINK} text-[13px] font-semibold border-0 bg-transparent cursor-pointer disabled:opacity-50`;
/**
 * What a line comes to in the split: its real cost once its amount is filled in, even when it comes to 0, and its
 * estimate only while the real amount is blank (the server's lib/jobCostTotals countedCost); null when it has neither.
 */
function shownTotal(l: Line): { total: number; currency: string } | null {
  const real = lineTotal(l.realAmount, l.realQty);
  if (real != null) return { total: real, currency: l.realCurrency };
  const est = lineTotal(l.estAmount, l.estQty);
  return est != null ? { total: est, currency: l.estCurrency } : null;
}

/** Totals per currency, in the order the currencies first come: adding currencies up would take an exchange rate. */
function byCurrency(totals: ({ total: number; currency: string } | null)[]): [string, number][] {
  const sums = new Map<string, number>();
  for (const t of totals) if (t) sums.set(t.currency, (sums.get(t.currency) ?? 0) + t.total);
  return [...sums];
}

interface Props {
  masterJob: interfaces.MasterJobItem;
  /** What its Master B/L is called: "MAWB", "MBL" */
  bolWord: string;
}

// A sum in EUR as the screen writes it; a currency without a ČNB rate is named instead of being left out.
const eurText = ({ eur, missing }: EurTotal) => (eur === null ? `no ČNB rate for ${missing.join(", ")}` : `${money(eur)} EUR`);

// A master job's buying costs. Each line is shared out over the master job's shipments - by W/M or
// the same part each, as the line says. The split below always shows how that stands; a shipment
// carries its share, as a read-only row of its own Costs Breakdown, once the split is processed.
export function MasterJobCostsTab({ masterJob, bolWord }: Props) {
  // The EUR figures wait for the rates: until they are in - or when they could not be read - every
  // currency would read as one without a rate, so the figures are left out instead.
  const { rates, fixingLabel, isLoading: ratesLoading, isError: ratesError } = useLatestRates();
  const ratesReady = !ratesLoading && !ratesError;
  const message = useMessages();
  const queryClient = useQueryClient();
  // Column widths the user dragged, kept per user in this browser, as on the Shipments grid: the
  // buying costs and the split each have their own.
  const { user } = useAuth();
  const costSizing = useColumnWidths(user?.id, "master-job-costs");
  const splitSizing = useColumnWidths(user?.id, "master-job-split");
  const categoryStays = (costSizing.widthOf("category") ?? 0) > STAYS_MAX ? "" : STAYS;
  const readCosts = () => api.invoicing.invoicingMasterJobCosts(masterJob.id);
  const { data, dataUpdatedAt, isError, isFetching, error, refetch } = useQuery({
    queryKey: masterJobCostsKey(masterJob.id),
    queryFn: readCosts,
    // Read on every opening of the tab, as the header and the other tabs are: a shipment or a cost a colleague added is
    // in both then (fault 92).
    refetchOnMount: "always",
    // A read that failed is tried again by itself until the server answers.
    refetchInterval: (query) => (query.state.status === "error" ? 15_000 : false),
  });
  // A filled buying cost is locked: a double-click opens its row, a click elsewhere locks it again. A
  // line not filled yet (just added) stays open. Each field still saves as before. An amount typed as 0 is filled in.
  const { openKey, open, close } = useOpenRow();
  const filled = (l: Line) => !!l.category || amountFilledIn(l.estAmount) || amountFilledIn(l.realAmount);

  // With several saves on their way (fields left one after another) an answer can arrive after a
  // later one's: the view is then read again once the last is in, rather than taken from either.
  const writeKey = [...MASTER_JOB_COSTS_WRITE_KEY, masterJob.id];
  // The writes go out one after another, so a save is judged on the one before it (withOwnSaves).
  const scope = { id: `master-job-costs:${masterJob.id}` };
  const overlapped = useRef(false);
  const applied = (view: View) => {
    if (queryClient.isMutating({ mutationKey: writeKey }) > 1) {
      overlapped.current = true;
      return;
    }
    if (overlapped.current) {
      overlapped.current = false;
      void queryClient.invalidateQueries({ queryKey: masterJobCostsKey(masterJob.id) });
    } else {
      // A read begun before this save would put the view from before it back.
      void queryClient.cancelQueries({ queryKey: masterJobCostsKey(masterJob.id) });
      queryClient.setQueryData(masterJobCostsKey(masterJob.id), view);
    }
    refreshAfterMasterJobCosts(queryClient);
  };
  // A failed save leaves the view as the server has it now (an answer skipped above included).
  const failed = (what: string) => (err: unknown) => {
    message.error(`${what}: ${apiErrorMessage(err)}`);
    // With another save still on its way the view is read after that one: read now, it could come back from before it.
    if (queryClient.isMutating({ mutationKey: writeKey }) > 1) {
      overlapped.current = true;
      return;
    }
    overlapped.current = false;
    void queryClient.invalidateQueries({ queryKey: masterJobCostsKey(masterJob.id) });
    // A save before it may have gone through and waited for this one: the Result card counts it too.
    refreshAfterMasterJobCosts(queryClient);
  };

  // This screen's own saves of each line, for the next one not to take them for a colleague's.
  const ownSaves = useRef(new Map<string, OwnSaves>());
  // And those whose answer was lost: the server may have them.
  const lostSaves = useRef(new Map<string, OwnSaves>());
  // The line just added: its Category takes the focus once it is on screen.
  const newLine = useRef<string | null>(null);
  // The lines whose adding got no answer, by the line they are a copy of ("" for a new one).
  const unsure = useRef(new Map<string, string>());
  // A line is added under an id made here. With the answer lost it is looked for before it is called failed, and asked
  // for again under the same id: the server adds it once (faults 45, 90).
  const addLine = async (copyOf: string, params: controllers.CreateMasterJobCostRequest) => {
    const before = unsure.current.get(copyOf);
    const there = (view: View | undefined, id: string) => !!view?.lines.some((l) => l.id === id);
    const lineId = before && !there(queryClient.getQueryData<View>(masterJobCostsKey(masterJob.id)), before) ? before : uuid();
    unsure.current.set(copyOf, lineId);
    try {
      const view = await writeOrLookAgain(() => api.invoicing.invoicingMasterJobCostAdd(masterJob.id, { ...params, lineId }), readCosts, (now) => there(now, lineId));
      unsure.current.delete(copyOf);
      return { view, lineId };
    } catch (err) {
      if (!answerLost(err)) unsure.current.delete(copyOf);
      throw err;
    }
  };
  // A new line: Qty = 1 on both sides (the currencies are CZK until changed).
  const add = useMutation({
    mutationKey: writeKey,
    scope,
    mutationFn: () => addLine("", { splitMethod: "wm", estQty: "1", realQty: "1" }),
    onSuccess: ({ view, lineId }) => {
      newLine.current = lineId;
      applied(view);
    },
    onError: failed("Could not add the buying cost"),
  });
  const update = useMutation({
    mutationKey: writeKey,
    scope,
    mutationFn: ({ shown: { line, at }, patch }: Change) => {
      const lost: OwnSaves = lostSaves.current.get(line.id) ?? new Map();
      lostSaves.current.set(line.id, lost);
      return sendOverLost(withOwnSaves(wasOf(line, patch), ownSaves.current.get(line.id), at), patch, lost, at, (was) =>
        writeOrLookAgain(
          () => api.invoicing.invoicingMasterJobCostUpdate(masterJob.id, line.id, { ...patch, was }),
          readCosts,
          (now) => hasSaved(now.lines.find((l) => l.id === line.id), patch),
        ),
      );
    },
    onSuccess: (view: View, { shown, patch }) => {
      const saved = view.lines.find((l) => l.id === shown.line.id);
      const own: OwnSaves = ownSaves.current.get(shown.line.id) ?? new Map();
      // As the server stored it, which may be less than was sent: a shipment no longer linked is dropped from those taken out.
      noteOwnSave(own, saved ? wasOf(saved, patch) : patch, Date.now());
      // Another charge may be charged on or not by itself: that is this screen's own change too.
      if (saved && patch.category !== undefined) noteOwnSave(own, { chargeOn: saved.chargeOn }, Date.now());
      ownSaves.current.set(shown.line.id, own);
      const alsoOn = saved ? invoiceAlsoOnText(saved) : "";
      if (alsoOn) message.warning(alsoOn);
      applied(view);
    },
    onError: failed("Could not save the change"),
  });
  const remove = useMutation({
    mutationKey: writeKey,
    scope,
    // Held to all the screen showed of the line: one a colleague filled in meanwhile is not deleted unseen (fault 5).
    mutationFn: ({ line, at }: Shown) =>
      sendOverLost(withOwnSaves(wasOf(line, line), ownSaves.current.get(line.id), at), {}, lostSaves.current.get(line.id) ?? new Map(), at, ({ excludedShipmentIds = [], ...was }) =>
        writeOrLookAgain(
          () => api.invoicing.invoicingMasterJobCostDelete(masterJob.id, line.id, { ...was, excludedShipmentIds: excludedShipmentIds.join(",") }),
          readCosts,
          (now) => !now.lines.some((l) => l.id === line.id),
        ),
      ),
    onSuccess: (view: View, { line }) => {
      // Its adding may have had no answer: the next one is a new line, not this one again.
      for (const [copyOf, lineId] of unsure.current) if (lineId === line.id) unsure.current.delete(copyOf);
      applied(view);
    },
    onError: failed("Could not delete the row"),
  });
  // A copy goes in below its line, with what it costs, how it is split and the shipments taken out of it; not its invoice
  // number or Received, which belong to one invoice. The server makes it of the line it has: a change a colleague, or
  // this screen, saved a moment ago is in it (fault 44).
  const duplicate = useMutation({
    mutationKey: writeKey,
    scope,
    mutationFn: (line: Line) => addLine(line.id, { copy: true, afterCostId: line.id }),
    onSuccess: ({ view }) => applied(view),
    onError: failed("Could not duplicate the row"),
  });
  // The shares are in the shipments' Costs Breakdowns (and their totals) the moment this answers.
  const processSplit = useMutation({
    mutationKey: writeKey,
    scope,
    mutationFn: () => writeOrLookAgain(() => api.invoicing.invoicingMasterJobProcessSplit(masterJob.id), readCosts, (now) => now.split.inSync),
    onSuccess: (view: View) => {
      applied(view);
      message.success("The split is in the shipments' Costs Breakdowns");
    },
    onError: failed("Could not process the split"),
  });

  const save = (line: Line, patch: Patch) => update.mutate({ shown: { line, at: dataUpdatedAt }, patch });
  // A field typed in: what the save is judged on is the line as it was when the typing began. The box takes the line's
  // value again when it is not saved (CostInput).
  const saveTyped = (shown: Shown, patch: Patch) => update.mutateAsync({ shown, patch });
  // An amount typed as people write it ("1 250,50"); one that isn't a number, or can be read two ways, is refused here.
  const saveAmount = (field: "estQty" | "estAmount" | "realQty" | "realAmount") => (text: string, shown: Shown, again: boolean) => {
    const twoWays = ambiguousFigure(text);
    if (twoWays) {
      message.error(twoWays);
      return undefined;
    }
    const value = normaliseAmount(text);
    if (value === null) {
      message.error(`Could not save the change: ${notAnAmount(text)}`);
      return undefined;
    }
    const now = shown.line[field];
    return !again && value === (now == null ? "" : String(Number(now))) ? undefined : saveTyped(shown, { [field]: value });
  };
  const saveText = (field: "description") => (text: string, shown: Shown, again: boolean) =>
    !again && text.trim() === shown.line[field] ? undefined : saveTyped(shown, { [field]: text.trim() });
  // Received follows the invoice number being filled in; it can't be ticked by hand. Only a changed
  // number is saved, as on a shipment's Costs Breakdown: leaving the field as it was changes nothing.
  const saveInvoiceNumber = (text: string, shown: Shown, again: boolean) => {
    const invoiceNumber = text.trim();
    return !again && invoiceNumber === shown.line.invoiceNumber ? undefined : saveTyped(shown, { invoiceNumber, received: invoiceNumber !== "" });
  };
  // A currency change on Estimated is mirrored to Real while Real is empty - a real amount filled in, even 0, keeps its
  // own - and not on a paid invoice's line, whose real side stays as paid (the server would refuse the whole change).
  const saveEstCurrency = (line: Line, currency: string) =>
    save(line, { estCurrency: currency, ...(amountFilledIn(line.realAmount) || line.invoicePaidOn ? {} : { realCurrency: currency }) });
  // A shipment in or out of a line's split: the other shipments share the line out between them. The tick before may be
  // saved and not on screen yet, while a field's save is still on its way: it is among this screen's own saves.
  const saveInSplit = (line: Line, shipmentId: string, inSplit: boolean) => {
    const { excludedShipmentIds: out = [] } = withOwnSaves({ excludedShipmentIds: line.excludedShipmentIds }, ownSaves.current.get(line.id), dataUpdatedAt);
    const others = out.filter((id) => id !== shipmentId);
    save(line, { excludedShipmentIds: inSplit ? others : [...others, shipmentId] });
  };

  // Not while a field is saved: a box or an icon clicked straight from a field being typed in would be greyed by that
  // field's save before the mouse button is up, and the click lost (fault 47). The writes wait for one another anyway.
  const busy = useIsMutating({ mutationKey: writeKey, predicate: (m) => !isFieldSave(m.state.variables) }) > 0;
  const [tariffs, setTariffs] = useState(false);
  // The line whose deletion is asked about, as it was shown then.
  const [removing, setRemoving] = useState<{ shown: Shown; name: string } | null>(null);
  // A box or an icon is greyed while its change is saved, which takes the focus off it: it gets it back.
  const table = useRef<HTMLDivElement>(null);
  const focusBack = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const [secondAddClick] = useState(doubleClickGuard);
  // Delete was confirmed: once its question is closed, the focus goes to Add buying cost.
  const deleted = useRef(false);
  useEffect(() => {
    if (busy) return;
    const added = newLine.current && table.current?.querySelector<HTMLElement>(`[data-cost-line="${newLine.current}"] input[type="search"]`);
    const field = added || focusBack.current;
    if (added) newLine.current = null;
    focusBack.current = null;
    // Not from a field the user is typing in by now (fault 46); the Add button still has the focus of its own click.
    const active = document.activeElement;
    const free = !active || active === document.body || (!!added && active === addButton.current);
    if (field?.isConnected && free) field.focus();
  }, [busy, data]);

  const loadError = isError && (
    <Alert
      type="error"
      showIcon
      message={`Could not load the costs: ${apiErrorMessage(error)}`}
      description={data ? "The costs below are as they were last loaded." : undefined}
      action={
        <button type="button" onClick={() => void refetch()} disabled={isFetching} className={`${BTN} ${BTN_SM}`}>
          {isFetching && <LoadingOutlined />}
          Try again
        </button>
      }
    />
  );
  if (!data) {
    if (loadError) return loadError;
    return (
      <div className={`${CARD} p-8 flex justify-center`}>
        <Spin />
      </div>
    );
  }

  const { lines, houses, shares, split } = data;
  // An air master job shares its costs by chargeable weight, any other by W/M.
  const weight = splitWeightWords(data.byChargeableWeight);
  const splitOptions = [
    { value: "wm", label: weight.option },
    { value: "shipment", label: "Per shipment" },
  ];
  const shareOf = (lineId: string, shipmentId: string) => shares.find((s) => s.lineId === lineId && s.shipmentId === shipmentId);
  const splitLines = lines.filter((l) => l.inSplit);
  // All the split shares out, per currency.
  const allIn = byCurrency(splitLines.map(shownTotal));
  // The table's totals under Est. Amount and Real Cost, per currency: every line, the filled ones.
  const estTotals = byCurrency(lines.map((l) => {
    const total = lineTotal(l.estAmount, l.estQty);
    return total ? { total, currency: l.estCurrency } : null;
  }));
  const realTotals = byCurrency(lines.map((l) => {
    const total = lineTotal(l.realAmount, l.realQty);
    return total ? { total, currency: l.realCurrency } : null;
  }));
  // Billed shipments that left keep their part: it is off what the others share, so the columns still add up.
  const stillCarried = split.stillCarried ?? [];
  const goneName = (jobNumber: string) => jobNumber || "A shipment that left";
  const carriedOfLine = (l: Line) => stillCarried.flatMap((s) => s.shares.filter((c) => c.lineId === l.id));
  const stillCarriedNote = stillCarried.length > 0 && (
    <span className="text-[12px] text-amber-700">
      {stillCarried
        .map((s) => `${goneName(s.jobNumber)} still carries ${byCurrency(s.shares.map((c) => ({ total: Number(c.amount), currency: c.currency }))).map(([currency, total]) => `${money(total)} ${currency}`).join(" + ")}`)
        .join("; ")}
      : billed and no longer on this Master Job.{houses.some(mayCarry) ? " The others share the rest." : ""} Credit {stillCarried.length === 1 ? "its invoice" : "their invoices"} and process the
      split again to share the whole cost out.
    </span>
  );
  // For checking the total: the same amounts in EUR at today's ČNB rates, without the ROE %. The split itself stays in the currencies as received.
  const allInEur = eurTotal(allIn, rates);
  // A cancelled or Short-shipped shipment is listed and marked, but gets no part and isn't counted.
  const counted = houses.filter(mayCarry);
  // Of a cost of one container, the shipments in it, each with what of it is there.
  const countedOf = (l: Line) => housesInContainer(l.containerNumber, counted);
  const noneCarries = houses.length > 0 && counted.length === 0;
  const housesInLine = (l: Line) => countedOf(l).filter((h) => !l.excludedShipmentIds.includes(h.shipmentId));
  // The shipments that would carry a part of the line: by W/M, only those with a W/M.
  const carriersOf = (l: Line) => countedOf(l).filter((h) => l.splitMethod !== "wm" || h.freightTon > 0);
  const carriersInLine = (l: Line) => carriersOf(l).filter((h) => !l.excludedShipmentIds.includes(h.shipmentId));
  // Only a shipment still in a W/M line's split is missing a share by having no W/M.
  const noWm = counted.filter((h) => !(h.freightTon > 0) && splitLines.some((l) => l.splitMethod === "wm" && !l.excludedShipmentIds.includes(h.shipmentId) && countedOf(l).some((c) => c.shipmentId === h.shipmentId)));
  // A cost of a container no shipment is in, a cancelled or Short-shipped one neither: the server does not process the split while a shipment still has a part of it.
  const lostContainers = splitLines.filter((l) => l.containerNumber && houses.length > 0 && housesInContainer(l.containerNumber, houses).length === 0 && (amountFilledIn(l.estAmount) || amountFilledIn(l.realAmount)));
  // Any other cost of a container nobody who counts is in: nobody can carry it.
  const emptyContainers = splitLines.filter((l) => l.containerNumber && counted.length > 0 && countedOf(l).length === 0 && !lostContainers.includes(l));
  const containerCosts = (of: Line[]) => of.map((l) => `${l.category ? chargeLabel(l.category) : "A cost"} (${l.containerNumber})`).join(", ");
  const totalWm = counted.reduce((sum, h) => sum + h.freightTon, 0);
  // Every shipment still in the line's split unlinked since (or, by W/M, left with no W/M): its cost
  // lands on nobody. A W/M line no shipment has a W/M for is the "no W/M" warning's.
  const nobodyCarries = splitLines.filter((l) => carriersOf(l).length > 0 && carriersInLine(l).length === 0 && !(split.onNobody ?? []).some((a) => a.lineId === l.id));
  // A billed shipment keeps its part, so a cost that changed since can be left on nobody, or be less than they carry.
  const lineName = (id: string) => {
    const line = lines.find((l) => l.id === id);
    return line ? (line.category ? chargeLabel(line.category) : "A cost") : "A deleted cost";
  };
  const noneCanCarry = (id: string) => lines.some((l) => l.id === id && carriersInLine(l).length === 0);
  const uneven = unevenSplit(split, lineName, noneCanCarry, houses.length === 0).map((u) => (
    <div key={u.key} className={`${WARNING_BANNER} mx-4 mt-3`}>
      <WarningOutlined className={WARNING_ICON} />
      <span className={WARNING_TEXT}>
        <strong>{u.what}</strong> {u.why}
      </span>
    </div>
  ));
  const billedHere = new Set(split.billed ?? []);
  // A shipment cancelled or Short-shipped after it was billed carries the part it was billed with all the same.
  const billedCarrying = houses.filter((h) => !mayCarry(h) && billedHere.has(h.shipmentId) && shares.some((s) => s.shipmentId === h.shipmentId && (s.real ?? s.est) != null)).map((h) => h.jobNumber);
  // Who gets no part of a line as the cost is on it already: said, or the parts would not seem to add up.
  const elsewhere = split.elsewhere ?? [];
  const elsewhereNames = houses.filter((h) => elsewhere.some((e) => e.shipmentId === h.shipmentId)).map((h) => h.jobNumber);
  const leftCarrying = split.leftCarrying ?? [];
  // Each line and the whole master job against their estimates, worked out on the server at today's ČNB rates.
  const { vsEstimate, totalVsEstimate: totalVs } = data;
  const status = splitStatus(split);
  const leftCarryingNote = leftCarrying.length > 0 && (
    <div className={`${WARNING_BANNER} mx-4 mt-3 mb-3`}>
      <WarningOutlined className={WARNING_ICON} />
      <span className={WARNING_TEXT}>
        <strong>
          {leftCarrying.map((s) => goneName(s.jobNumber)).join(", ")} left this Master Job, but still {leftCarrying.length === 1 ? "carries its" : "carry their"} share of the
          costs.
        </strong>{" "}
        Process the split to take it off.
      </span>
    </div>
  );
  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-4 py-3">
      {splitLines.some((l) => l.chargeOn) && (
        <span className={`${HINT} mr-auto`}>
          {splitLines.filter((l) => l.chargeOn).map((l) => (l.category ? chargeLabel(l.category) : "A cost")).join(", ")}: charged on, so each shipment&apos;s part also goes to its selling, at the same
          amount.
        </span>
      )}
      {split.sellingOnInvoices > 0 && (
        <span className="text-[12px] text-amber-700">
          {split.sellingOnInvoices} charged-on selling row{split.sellingOnInvoices === 1 ? " is" : "s are"} on an issued invoice and stay
          {split.sellingOnInvoices === 1 ? "s" : ""} as invoiced: credit the invoice to change {split.sellingOnInvoices === 1 ? "it" : "them"}.
        </span>
      )}
      {/* A billed shipment keeps what it carries of the split, buying and selling, until its invoice is credited. */}
      {(split.billedKept ?? []).length > 0 && (
        <span className="text-[12px] text-amber-700">
          {split.billedKept.map((id) => houses.find((h) => h.shipmentId === id)?.jobNumber ?? id).join(", ")}{" "}
          {split.billedKept.length === 1 ? "is" : "are"} billed and keep{split.billedKept.length === 1 ? "s" : ""} the costs{" "}
          {split.billedKept.length === 1 ? "it carries" : "they carry"}: processing doesn&apos;t change {split.billedKept.length === 1 ? "it" : "them"}. Credit the
          invoice to change {split.billedKept.length === 1 ? "it" : "them"}.
        </span>
      )}
      {stillCarriedNote}
      {status && (
        <Tooltip title={status.sentence}>
          <Pill tone={status.tone}>{status.label}</Pill>
        </Tooltip>
      )}
      {allIn.length > 0 && (
        // Broken between the amounts on a narrow screen, never within one (fault 93).
        <span className="text-right text-[13px] font-semibold tabular-nums text-slate-900">
          All in:{" "}
          {allIn.map(([currency, total], i) => (
            <Fragment key={currency}>
              {i > 0 && " + "}
              <span className="whitespace-nowrap">
                {money(total)} {currency}
              </span>
            </Fragment>
          ))}
          {!(allIn.length === 1 && allIn[0]![0] === "EUR") && ratesReady && (
            <Tooltip title={`At the rates of ${fixingLabel || "today's ČNB fixing"}, without the ROE %. The split stays in the currencies as received.`}>
              <span className="text-indigo-700"> = {eurText(allInEur)}</span>
            </Tooltip>
          )}
        </span>
      )}
      <button
        type="button"
        disabled={split.inSync || busy}
        onClick={() => processSplit.mutate()}
        className={`${BTN_PRIMARY} ${BTN_SM}`}
      >
        {processSplit.isPending && <LoadingOutlined />}
        Process the split
      </button>
    </div>
  );

  return (
    <div className="costs-landscape flex flex-col gap-4">
      {loadError}
      {tariffs && <TariffEstimatesDrawer masterJob={masterJob} lines={lines} onClose={() => setTariffs(false)} />}
      <SectionCard
        title="Buying costs"
        bodyClassName="rounded-b-xl overflow-hidden"
        extra={
          <>
            {freightKindOf(masterJob.tradeDirection, masterJobModeOf(masterJob)) === "sea" && (
              <button type="button" onClick={() => setTariffs(true)} className={BTN_BAR} title="The containers priced by the approved tariffs, to add as estimated costs">
                From Tariffs
              </button>
            )}
            <button ref={addButton} type="button" onClick={(e) => !secondAddClick(e) && add.mutate()} disabled={add.isPending} className={`${BTN_PRIMARY} ${BTN_SM}`}>
              {add.isPending ? <LoadingOutlined /> : <PlusOutlined />}
              Add buying cost
            </button>
          </>
        }
      >
        <p className={`m-0 px-4 pt-3 pb-2 ${HINT}`}>
          Each line is split over the {counted.length} linked shipment{counted.length === 1 ? "" : "s"}, and Process the split puts it in their
          Costs Breakdown, read-only there. Double-click a filled line to change it: on a touch screen tap it twice, from the keyboard press Enter
          in it.
        </p>
        <div ref={table} className={`overflow-x-auto ${ROOM_FOR_FOCUS} print:overflow-visible`}>
          <table className={`w-full min-w-[1466px] border-separate border-spacing-0 ${PRINTED}`}>
            <thead>
              <tr>
                <th colSpan={4} className="border-b border-slate-200" />
                <th colSpan={3} className={`${HEAD} !text-center bg-indigo-50 !text-indigo-700`}>
                  Estimated buying costs
                </th>
                <th colSpan={5} className={`${HEAD} ${SPLIT_LINE} !text-center bg-amber-50 !text-amber-700`}>
                  Real buying costs
                </th>
                <th colSpan={4} className="border-b border-slate-200" />
              </tr>
              <tr>
                <ResizableTh
                  sizing={costSizing}
                  k="inSplit"
                  className={`${HEAD} !text-center whitespace-nowrap`}
                  title="Share this cost out over the shipments. Untick it to keep the line on the master job only: no shipment carries it."
                >
                  In split
                </ResizableTh>
                {/* The shipment's column widths. The master job's own columns (In split, Vs estimate, Split)
                    leave less room, so each keeps at least its width in the shipment's narrowest table (1240px). */}
                <ResizableTh sizing={costSizing} k="category" className={`${HEAD} ${CATEGORY} ${categoryStays}`}>Category</ResizableTh>
                <ResizableTh sizing={costSizing} k="description" className={`${HEAD} w-[12%] min-w-[150px]`}>Description</ResizableTh>
                <ResizableTh sizing={costSizing} k="vendor" className={`${HEAD} w-[10%] min-w-[150px]`}>Vendor</ResizableTh>
                <ResizableTh sizing={costSizing} k="estQty" className={`${HEAD} !text-center w-[5%] min-w-[68px]`}>Qty</ResizableTh>
                <ResizableTh sizing={costSizing} k="estAmount" className={`${HEAD} text-right w-[8%] min-w-[100px]`}>Est. Amount</ResizableTh>
                <ResizableTh sizing={costSizing} k="estCurrency" className={`${HEAD} w-[6%] min-w-[75px]`}>Cur</ResizableTh>
                <ResizableTh sizing={costSizing} k="realQty" className={`${HEAD} ${SPLIT_LINE} !text-center w-[5%] min-w-[68px]`}>Qty</ResizableTh>
                <ResizableTh sizing={costSizing} k="realCost" className={`${HEAD} text-right w-[8%] min-w-[100px]`}>Real Cost</ResizableTh>
                <ResizableTh sizing={costSizing} k="realCurrency" className={`${HEAD} w-[6%] min-w-[75px]`}>Cur</ResizableTh>
                <ResizableTh sizing={costSizing} k="invoiceNumber" className={`${HEAD} w-[8%] min-w-[100px]`}>Invoice number</ResizableTh>
                <ResizableTh sizing={costSizing} k="received" className={`${HEAD} !text-center w-[5%]`} title="Supplier invoice received">Received</ResizableTh>
                <ResizableTh sizing={costSizing} k="vsEstimate" className={`${HEAD} text-right`} title="The real cost against the estimate">Vs estimate</ResizableTh>
                <ResizableTh sizing={costSizing} k="split" className={HEAD} title={`How the line is shared out: ${data.byChargeableWeight ? "by chargeable weight" : "by W/M (freight tons)"}, or the same part for each shipment.`}>
                  Split
                </ResizableTh>
                <ResizableTh
                  sizing={costSizing}
                  k="chargeOn"
                  className={`${HEAD} !text-center`}
                  title="Charge this cost on to the customers at cost: once the split is processed, each shipment's part is also a line of its selling. Demurrage and detention start ticked."
                >
                  Charge on
                </ResizableTh>
                <th className={`${HEAD} w-[70px] print:hidden`} />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 && (
                <tr>
                  <td colSpan={16} className="px-4 py-8 text-center">
                    <button type="button" onClick={(e) => !secondAddClick(e) && add.mutate()} disabled={add.isPending} className={ADD_FIRST_BTN}>
                      No buying costs yet — add the first one
                    </button>
                    <CopyEstimates masterJob={masterJob} />
                  </td>
                </tr>
              )}
              {lines.map((line, index) => {
                const locked = openKey !== line.id && filled(line);
                const control = locked ? LOCKED_CONTROL : "";
                const input = locked ? LOCKED_INPUT : "";
                const shown: Shown = { line, at: dataUpdatedAt };
                const name = `row ${index + 1}, ${[line.category ? chargeLabel(line.category) : "no category yet", line.description, line.vendor].filter(Boolean).join(", ")}`;
                const lockedProps = locked ? { open: false, tabIndex: -1 } : {};
                // A line of a supplier invoice marked paid stays as paid: its real cost, invoice number and vendor
                // are refused until the payment is taken back on Finance → Accounts Payable (D11), and it isn't deleted.
                const paidOn = line.invoicePaidOn;
                const billing = locked || !!paidOn;
                const billingInput = billing ? LOCKED_INPUT : "";
                const paidTitle = paidOn
                  ? `On a supplier invoice marked paid on ${formatDate(paidOn)}: its real cost, invoice number and vendor stay as paid until the payment is taken back on Finance → Accounts Payable`
                  : undefined;
                const rowTitle = paidTitle ?? (locked ? "Double-click to edit" : undefined);
                // The whole value too: a narrow column cuts it off.
                const fullTitle = (value: string | null) => [value, rowTitle].filter(Boolean).join("\n") || undefined;
                return (
                <tr
                  key={line.id}
                  data-cost-line={line.id}
                  {...(locked ? {} : { [OPEN_ROW_ATTR]: "" })}
                  onDoubleClick={locked ? (e) => open(line.id, e) : undefined}
                  // The row being typed in is the open one.
                  onFocus={locked ? undefined : () => openKey !== line.id && open(line.id)}
                  onKeyDown={locked ? openOnKey((e) => open(line.id, e)) : lockOnEnter(close)}
                  title={rowTitle}
                  className={`group hover:bg-slate-50/60 ${locked ? "cursor-pointer" : ""}`}
                >
                  <td className={`${CELL} text-center`}>
                    <Checkbox
                      className={control}
                      tabIndex={locked ? -1 : undefined}
                      checked={line.inSplit}
                      disabled={busy}
                      onChange={(e) => {
                        focusBack.current = e.nativeEvent.target as HTMLElement;
                        save(line, { inSplit: e.target.checked });
                      }}
                      aria-label={`${line.category ? chargeLabel(line.category) : "This cost"} in the split`}
                    />
                  </td>
                  <td className={`${CELL} max-w-[208px] ${categoryStays} group-hover:bg-slate-50`} title={fullTitle(line.category ? chargeLabel(line.category) : null)}>
                    <SearchSelect
                      variant="borderless"
                      className={`${CATEGORY_SELECT} ${control}`}
                      {...lockedProps}
                      optionFilterProp="label"
                      placeholder="—"
                      // null, not undefined, for none: the box would keep a pick that was refused (fault 117).
                      value={line.category || null}
                      options={chargeOptions(line.category, masterJobModeOf(masterJob))}
                      popupMatchSelectWidth={380}
                      onChange={(v: string) => save(line, { category: v })}
                      aria-label="Category"
                    />
                  </td>
                  <td className={CELL}>
                    <CostInput stored={line.description} shown={shown} onSave={saveText("description")} readOnly={locked} className={`${FIELD} ${input}`} title={fullTitle(line.description)} aria-label="Description" />
                  </td>
                  <td className={CELL} title={fullTitle(line.vendor)}>
                    <CostVendorCell line={line} shown={shown} locked={locked} paid={!!paidOn} onSave={(change, from) => saveTyped(from, change)} />
                  </td>
                  <td className={CELL}>
                    <CostInput stored={line.estQty ?? ""} shown={shown} onSave={saveAmount("estQty")} inputMode="decimal" onKeyDown={onlyNumbers} readOnly={locked} className={`${FIELD} text-center ${input}`} title={fullTitle(line.estQty)} aria-label="Estimated quantity" />
                  </td>
                  <td className={CELL}>
                    <CostInput stored={amountInBox(line.estAmount)} shown={shown} onSave={saveAmount("estAmount")} inputMode="decimal" onKeyDown={onlyNumbers} readOnly={locked} className={`${FIELD} text-right ${input}`} title={fullTitle(amountInBox(line.estAmount))} aria-label="Estimated amount" />
                  </td>
                  <td className={CELL}>
                    <CurrencyPicker locked={locked} value={line.estCurrency} onChange={(v) => saveEstCurrency(line, v)} ariaLabel="Estimated currency" />
                  </td>
                  <td className={`${CELL} ${SPLIT_LINE}`}>
                    <CostInput stored={line.realQty ?? ""} shown={shown} onSave={saveAmount("realQty")} inputMode="decimal" onKeyDown={onlyNumbers} readOnly={billing} className={`${FIELD} text-center ${billingInput}`} title={fullTitle(line.realQty)} aria-label="Real quantity" />
                  </td>
                  <td className={CELL}>
                    <CostInput stored={amountInBox(line.realAmount)} shown={shown} onSave={saveAmount("realAmount")} inputMode="decimal" onKeyDown={onlyNumbers} readOnly={billing} className={`${FIELD} text-right ${billingInput}`} title={fullTitle(amountInBox(line.realAmount))} aria-label="Real Cost" />
                  </td>
                  <td className={CELL}>
                    <CurrencyPicker locked={billing} value={line.realCurrency} onChange={(v) => !paidOn && save(line, { realCurrency: v })} ariaLabel="Real currency" />
                  </td>
                  <td className={CELL}>
                    <CostInput stored={line.invoiceNumber} shown={shown} onSave={saveInvoiceNumber} readOnly={billing} className={`${FIELD} ${billingInput}`} title={fullTitle(line.invoiceNumber)} aria-label="Invoice number" />
                    {line.supplierInvoiceId && (
                      <Tooltip title={paidOn ? `Paid on ${formatDate(paidOn)}, noted for the whole invoice on Finance → Accounts Payable` : "Its payment is noted for the whole invoice on Finance → Accounts Payable"}>
                        <Link href={apInvoiceHref(line.supplierInvoiceId)} className={`${LINK} block mt-0.5 text-[11px] leading-[14px]`}>
                          {paidOn ? `Paid ${formatDate(paidOn)}` : "Accounts Payable"}
                        </Link>
                      </Tooltip>
                    )}
                  </td>
                  <td className={`${CELL} text-center`}>
                    <Tooltip title="Received is ticked automatically once the invoice number is filled in">
                      <span>
                        <Checkbox checked={line.received} disabled tabIndex={-1} aria-label="Supplier invoice received" />
                      </span>
                    </Tooltip>
                  </td>
                  <td className={`${CELL} text-right`}>
                    {(() => {
                      const vs = vsEstimate[line.id];
                      return vs ? <ProfitVsEstimate delta={vs.delta} currency={vs.currency} className="inline-block max-w-[120px] !whitespace-normal" /> : EMPTY_CELL;
                    })()}
                  </td>
                  <td className={CELL}>
                    {/* Locked, it is out of reach of the keyboard too (its options take the focus and
                        the arrow keys); inert also lets the double-click through to the row. */}
                    <div
                      inert={locked}
                      // Reached by Tab while half in sight, the browser leaves it so.
                      onFocus={(e) => {
                        if (e.target.matches(":focus-visible")) e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                      }}
                    >
                      <Segmented
                        size="small"
                        className={control}
                        value={line.splitMethod}
                        disabled={!line.inSplit}
                        options={splitOptions}
                        onChange={(v) => save(line, { splitMethod: v as Line["splitMethod"] })}
                        aria-label="Split"
                      />
                      {(() => {
                        const choices = containerChoices(masterJob.containerNumbers, houses, line.containerNumber);
                        if (!choices.length || (locked && !line.containerNumber)) return null;
                        return (
                          <Select
                            size="small"
                            variant={locked ? "borderless" : "outlined"}
                            className={`mt-1 w-full ${control}`}
                            value={line.containerNumber}
                            disabled={!line.inSplit}
                            options={[{ value: WHOLE, label: "All containers" }, ...choices.map((value) => ({ value, label: value }))]}
                            popupMatchSelectWidth={false}
                            onChange={(v) => save(line, { containerNumber: v })}
                            aria-label="Container"
                          />
                        );
                      })()}
                    </div>
                  </td>
                  <td className={`${CELL} text-center`}>
                    <Checkbox
                      className={control}
                      title={line.chargeOn && !isDetailsManager(user?.role ?? "") ? "Once the split is processed, only a manager can take it off the customers' billing" : undefined}
                      tabIndex={locked ? -1 : undefined}
                      checked={line.chargeOn}
                      disabled={busy || !line.inSplit}
                      onChange={(e) => {
                        focusBack.current = e.nativeEvent.target as HTMLElement;
                        save(line, { chargeOn: e.target.checked });
                      }}
                      aria-label={`${line.category ? chargeLabel(line.category) : "This cost"} charged on to the customers`}
                    />
                  </td>
                  {/* Duplicate and Delete work on a locked row too, without opening it. */}
                  <td className={`${CELL} text-center whitespace-nowrap print:hidden`} onDoubleClick={(e) => e.stopPropagation()}>
                    <Tooltip title="Duplicate row">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(e) => {
                          focusBack.current = e.currentTarget;
                          duplicate.mutate(line);
                        }}
                        aria-label={`Duplicate ${name}`}
                        className={ICON_BTN_GHOST}
                      >
                        <CopyOutlined />
                      </button>
                    </Tooltip>
                    {paidOn ? (
                      // A disabled button fires no hover: the span takes it, so the reason still shows.
                      <Tooltip title="On a supplier invoice marked paid: take the payment back on Finance → Accounts Payable to delete it">
                        <span className="inline-flex">
                          <button type="button" disabled aria-label={`Delete ${name}`} className={ICON_BTN_DANGER}>
                            <DeleteOutlined />
                          </button>
                        </span>
                      </Tooltip>
                    ) : (
                      <Tooltip title="Delete row">
                        <button type="button" disabled={busy} onClick={() => setRemoving({ shown, name: line.category ? chargeLabel(line.category) : "this cost" })} aria-label={`Delete ${name}`} className={ICON_BTN_DANGER}>
                          <DeleteOutlined />
                        </button>
                      </Tooltip>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
            {/* Totals under Est. Amount and Real Cost, a line per currency, the currency under Cur. */}
            <tfoot>
              {/* Lined up at the top: with several currencies, the label and each side's first total share a line. */}
              <tr className="bg-slate-50 align-top">
                <td className={`${FOOT_LABEL} !leading-5`} colSpan={5}>
                  <span className={FOOT_STAYS}>Total buying</span>
                </td>
                <td className={FOOT}>
                  {estTotals.length > 0 ? estTotals.map(([currency, total]) => <div key={currency} className="leading-5">{money(total)}</div>) : EMPTY_CELL}
                </td>
                <td className={FOOT_UNIT}>
                  {estTotals.map(([currency]) => <div key={currency} className="leading-5">{currency}</div>)}
                </td>
                <td className={`${SPLIT_LINE} ${FOOT_LINE}`} />
                <td className={FOOT}>
                  {realTotals.length > 0 ? realTotals.map(([currency, total]) => <div key={currency} className="leading-5">{money(total)}</div>) : EMPTY_CELL}
                </td>
                <td className={FOOT_UNIT}>
                  {realTotals.map(([currency]) => <div key={currency} className="leading-5">{currency}</div>)}
                </td>
                <td className={FOOT_LINE} colSpan={6} />
              </tr>
              {totalVs && (
                <tr className="bg-slate-50">
                  <td className={FOOT_LABEL} colSpan={7}>
                    <span className={FOOT_STAYS}>Against the estimates</span>
                  </td>
                  <td className={`${SPLIT_LINE} ${FOOT_LINE}`} colSpan={5} />
                  <td className={FOOT}>
                    <ProfitVsEstimate delta={totalVs.delta} currency={totalVs.currency} className="inline-block max-w-[130px] !text-[13px] !whitespace-normal" />
                  </td>
                  <td className={FOOT_LINE} colSpan={3} />
                </tr>
              )}
            </tfoot>
          </table>
        </div>
      </SectionCard>

      <SectionCard title="Split over the shipments" extra={<CountChip count={counted.length} />} bodyClassName="rounded-b-xl overflow-hidden">
        {houses.length === 0 ? (
          <>
            <p className={`m-0 px-4 ${EMPTY_STATE}`}>No shipments are linked yet — the costs are split once there are some (Linked Shipments tab).</p>
            {leftCarryingNote}
            {uneven.length > 0 && <div className="pb-3">{uneven}</div>}
            {/* What a shipment that left still carries comes off it by processing: there is no other way to it here. */}
            {split.inSync ? stillCarriedNote && <div className="border-t border-slate-100 px-4 py-3">{stillCarriedNote}</div> : footer}
          </>
        ) : (
          <>
            {noWm.length > 0 && (
              <div className={`${WARNING_BANNER} mx-4 mt-3`}>
                <WarningOutlined className={WARNING_ICON} />
                <span className={WARNING_TEXT}>
                  <strong>
                    {noWm.map((h) => h.jobNumber).join(", ")} {noWm.length === 1 ? "has" : "have"} no weight or volume
                  </strong>
                  , so {noWm.length === 1 ? "it gets" : "they get"} no share of the lines split {weight.by}. Fill in the cargo to include{" "}
                  {noWm.length === 1 ? "it" : "them"}.
                </span>
              </div>
            )}
            {noneCarries && splitLines.length > 0 && (
              <div className={`${WARNING_BANNER} mx-4 mt-3`}>
                <WarningOutlined className={WARNING_ICON} />
                <span className={WARNING_TEXT}>
                  <strong>Every shipment on this Master Job is {outWords(houses)}</strong>, so none gets a part of its costs
                  {billedCarrying.length > 0 &&
                    `: only ${billedCarrying.join(", ")}, billed before, ${billedCarrying.length === 1 ? "keeps the part it has" : "keep the parts they have"}`}
                  .
                </span>
              </div>
            )}
            {leftCarryingNote}
            {nobodyCarries.length > 0 && (
              <div className={`${WARNING_BANNER} mx-4 mt-3`}>
                <WarningOutlined className={WARNING_ICON} />
                <span className={WARNING_TEXT}>
                  <strong>{nobodyCarries.map((l) => (l.category ? chargeLabel(l.category) : "A cost")).join(", ")}: no shipment carries this cost.</strong>{" "}
                  Tick a shipment to include it.
                </span>
              </div>
            )}
            {lostContainers.length > 0 && (
              <div className={`${WARNING_BANNER} mx-4 mt-3`}>
                <WarningOutlined className={WARNING_ICON} />
                <span className={WARNING_TEXT}>
                  <strong>{containerCosts(lostContainers)}: no shipment is in this container</strong>, so nobody can carry the cost, and the split is not processed while a
                  shipment still has a part of it. Pick its container again if its number was changed, tick the shipments in it on Container Details, or pick All containers.
                </span>
              </div>
            )}
            {emptyContainers.length > 0 && (
              <div className={`${WARNING_BANNER} mx-4 mt-3`}>
                <WarningOutlined className={WARNING_ICON} />
                <span className={WARNING_TEXT}>
                  <strong>{containerCosts(emptyContainers)}: no shipment is in this container</strong>, so
                  none carries the cost. Tick the shipments in it on Container Details, or pick All containers.
                </span>
              </div>
            )}
            {uneven}
            <p className={`m-0 px-4 pt-3 pb-2 ${HINT}`}>
              {splitLines.length > 0
                ? "Untick a shipment to take it out of a line's split: the ticked shipments share the whole line. A billed shipment keeps the part it was billed with, and a cancelled or Short-shipped one gets none."
                : "No cost is in the split: tick In split on a buying cost to share it out."}
            </p>
            {/* What the airline charges by beside what the customers do: the gap an air consolidation lives on (E4). */}
            {data.byChargeableWeight && (
              <p className="m-0 px-4 pb-2 text-[13px] tabular-nums text-slate-700">{mawbGapText(mawbGap(masterJob, counted.map((h) => h.freightTon)), bolWord)}</p>
            )}
            <div className="overflow-x-auto print:overflow-visible">
              <table className="w-full border-separate border-spacing-0 print:[zoom:0.6] [print-color-adjust:exact] [&_td:first-child]:!pl-4 [&_th:first-child]:!pl-4 [&_td:last-child]:!pr-4 [&_th:last-child]:!pr-4">
                <thead>
                  <tr>
                    <ResizableTh sizing={splitSizing} k="shipment" className={HEAD}>Shipment</ResizableTh>
                    <ResizableTh sizing={splitSizing} k="wm" className={`${HEAD} !text-right`}>{weight.head}</ResizableTh>
                    {splitLines.map((l) => (
                      <ResizableTh key={l.id} sizing={splitSizing} k={`line:${l.id}`} className={`${HEAD} !text-right`} title={l.description}>
                        {l.category ? chargeLabel(l.category) : "Cost"}
                        <span className="block font-normal normal-case text-slate-500">{l.splitMethod === "wm" ? weight.by : "per shipment"}</span>
                        {l.containerNumber && <span className="block font-normal normal-case text-slate-500">{l.containerNumber}</span>}
                      </ResizableTh>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {houses.map((h) => (
                    <tr key={h.shipmentId} className="hover:bg-slate-50/60">
                      <td className={CELL}>
                        <Link href={`/shipments/${h.shipmentId}?tab=costs`} className={`${REF} font-semibold ${LINK}`}>
                          {h.jobNumber}
                        </Link>
                        {h.cancelled && <Pill tone="slate" className="ml-2">Cancelled</Pill>}
                        {h.leftBehind && !h.cancelled && <Pill tone="slate" className="ml-2">Short-shipped</Pill>}
                        {billedHere.has(h.shipmentId) && <span className="block text-[11px] text-slate-500">Billed: keeps its part</span>}
                      </td>
                      <td className={`${CELL} text-right tabular-nums`}>
                        {h.freightTon > 0 ? (
                          weight.figure(h.freightTon)
                        ) : (
                          <Tooltip title={`No weight or volume — no share of the lines split ${weight.by}`}>
                            <span className="text-amber-600 cursor-help">—</span>
                          </Tooltip>
                        )}
                      </td>
                      {splitLines.map((l) => {
                        const s = shareOf(l.id, h.shipmentId);
                        const real = s?.real != null ? `${money(Number(s.real))} ${s.realCurrency ?? l.realCurrency}` : null;
                        const est = s?.est != null ? `${money(Number(s.est))} ${s.estCurrency ?? l.estCurrency}` : null;
                        const inContainer = housesInContainer(l.containerNumber, [h]).length > 0;
                        const inSplit = mayCarry(h) && inContainer && !l.excludedShipmentIds.includes(h.shipmentId);
                        const from = elsewhere.find((e) => e.lineId === l.id && e.shipmentId === h.shipmentId)?.by;
                        // The last shipment that carries it stays in: the line's cost has to land somewhere.
                        const carriers = carriersInLine(l);
                        const last = inSplit && carriers.length === 1 && carriers[0]!.shipmentId === h.shipmentId;
                        return (
                          <td key={l.id} className={`${CELL} text-right tabular-nums`}>
                            <div className="flex items-start justify-end gap-3">
                              <Tooltip title={!mayCarry(h) ? `${h.cancelled ? "Cancelled" : "Short-shipped, not in this box"}: ${billedHere.has(h.shipmentId) ? "it only keeps the part it was billed with" : "it gets no part of the costs"}` : !inContainer ? `Not in ${l.containerNumber}` : last ? "At least one shipment stays in the split" : undefined}>
                                <Checkbox
                                  checked={inSplit}
                                  disabled={busy || last || !mayCarry(h) || !inContainer}
                                  onChange={(e) => {
                                    focusBack.current = e.nativeEvent.target as HTMLElement;
                                    saveInSplit(l, h.shipmentId, e.target.checked);
                                  }}
                                  aria-label={`${h.jobNumber} in the split of ${l.category ? chargeLabel(l.category) : "this cost"}`}
                                />
                              </Tooltip>
                              <div className="min-w-[110px]">
                                {real ?? est ?? EMPTY_CELL}
                                {from && (
                                  <Tooltip
                                    title={
                                      from === "quote"
                                        ? billedHere.has(h.shipmentId)
                                          ? "Billed with the estimate of its quote: it keeps that, and the split gives it no part"
                                          : "Its estimate comes from its quote, so the split gives it none"
                                        : "Trucking keeps this cost on the shipment, so the split gives it none: it would count twice"
                                    }
                                  >
                                    <span className="block text-[11px] text-slate-500 cursor-help">{from === "quote" ? "from its quote" : "from Trucking"}</span>
                                  </Tooltip>
                                )}
                                {real && est && <span className="block text-[11px] text-slate-500">est. {est}</span>}
                              </div>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {stillCarried.map((s) => (
                    <tr key={s.shipmentId} className="bg-amber-50/40">
                      <td className={CELL}>
                        {s.jobNumber ? (
                          <Link href={`/shipments/${s.shipmentId}?tab=costs`} className={`${REF} font-semibold ${LINK}`}>
                            {s.jobNumber}
                          </Link>
                        ) : (
                          goneName("")
                        )}
                        <span className="block text-[11px] text-slate-500">Left, billed: keeps its part</span>
                      </td>
                      <td className={`${CELL} text-right`}>{EMPTY_CELL}</td>
                      {splitLines.map((l) => {
                        const parts = byCurrency(s.shares.filter((c) => c.lineId === l.id).map((c) => ({ total: Number(c.amount), currency: c.currency })));
                        return (
                          <td key={l.id} className={`${CELL} text-right tabular-nums`}>
                            {parts.length > 0 ? parts.map(([currency, total]) => `${money(total)} ${currency}`).join(" + ") : EMPTY_CELL}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-50">
                    <td className={FOOT_LABEL}>Line total</td>
                    <td className={`${FOOT} whitespace-nowrap`}>
                      <span className="mr-3 font-normal text-slate-500">
                        {counted.length} shipment{counted.length === 1 ? "" : "s"}
                      </span>
                      {weight.figure(totalWm)}
                    </td>
                    {splitLines.map((l) => {
                      const shown = shownTotal(l);
                      const total = shown?.total ?? null;
                      const currency = shown?.currency;
                      const inLine = housesInLine(l);
                      const lineWm = inLine.reduce((sum, h) => sum + h.freightTon, 0);
                      const byWm = l.splitMethod === "wm";
                      return (
                        <td key={l.id} className={FOOT}>
                          {total != null ? `${money(total)} ${currency}` : EMPTY_CELL}
                          {total != null && currency !== "EUR" && ratesReady && (
                            <span className="block text-[11px] font-normal text-slate-500">
                              {eurText(eurTotal([[currency ?? "", total]], rates))}
                            </span>
                          )}
                          {/* What one W/M (one chargeable kg) costs on a line split by it, over the shipments in its split. */}
                          {total != null && byWm && lineWm > 0 && carriedOfLine(l).length === 0 && !(split.billedKept ?? []).length && (
                            <span className="block text-[11px] font-normal text-slate-500">
                              ({currency} {money(weight.unitPrice(total, lineWm))} {weight.priceUnit})
                            </span>
                          )}
                          {inLine.length < counted.length && (
                            <span className="block text-[11px] font-normal text-slate-500">
                              {inLine.length} of {counted.length} shipments{byWm ? ` · ${weight.withUnit(lineWm)}` : ""}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              </table>
            </div>
            {elsewhereNames.length > 0 && (
              <p className={`m-0 px-4 py-2 ${HINT}`}>
                {elsewhereNames.join(", ")} {elsewhereNames.length === 1 ? "has" : "have"} a part of these costs from {elsewhereNames.length === 1 ? "its" : "their"} quote
                or from Trucking instead of from the split, so the parts don&apos;t add up to the line total.
              </p>
            )}
            {footer}
          </>
        )}
      </SectionCard>
      <MasterJobResultCard masterJobId={masterJob.id} vsEstimate={totalVs} />
      <ConfirmModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove.mutate(removing.shown);
          deleted.current = true;
          setRemoving(null);
        }}
        // The focus goes back to the bin that asked, which goes with its row (or is greyed until then).
        afterClose={() => {
          if (deleted.current) addButton.current?.focus();
          deleted.current = false;
        }}
        title={`Delete ${removing?.name ?? "this cost"}?`}
        description="The cost goes from this Master Job, and it can't be brought back. The shipments carry their part until the split is processed again."
        confirmLabel="Delete"
        danger
      />
    </div>
  );
}

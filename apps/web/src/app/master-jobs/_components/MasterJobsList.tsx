"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker, Tooltip } from "antd";
import { ClearOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { AppGrid, type AppGridColumn, type KeptGridView } from "@/components/AppGrid";
import { StaleNotice } from "@/components/finance/StaleNotice";
import { LoadFailed } from "@/components/LoadFailed";
import { TOOLBAR_BUTTON_CLASS } from "@/components/gridFilters";
import { apiErrorMessage } from "@/lib/api";
import { COLUMN_MAP, DROPDOWN_OPTIONS, joinDateTime } from "@/lib/columnConfig";
import { SHORT_DATE_FORMATS, businessToday, formatDate, formatDateTime } from "@/lib/date";
import { LOAD_TYPE_FILTER_OPTIONS, loadTypeLabel } from "@/lib/enums";
import { masterJobModeOf } from "../_lib/masterJobWords";
import { compareMczNumbers, matchesMczSearch } from "@/lib/mcz";
import { normalizeMoneyInput, volumeInputText } from "@/lib/money";
import { emailBehind, nameOf, personText, type PeopleNames } from "@/lib/personNames";
import { isPlainClick, replaceQuery, replaceSearchParams } from "@/lib/urlParams";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { useMasterJobCostStates, type MasterJobCostState } from "@/hooks/useMasterJobMoney";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { useAuth } from "@/lib/auth/AuthContext";
import { PillTabs } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { BTN_PRIMARY, EMPTY, HINT, LINK, REF } from "@/styles/ui";
import { RELEASE_ROWS } from "../_lib/fieldLabels";
import { LIST_STORAGE_KEY, placeNewColumnsHere } from "../_lib/newColumns";
import { boxText, dayRange, goTo, openParams } from "../_lib/listAddress";
import { DUE_TONES, compareNextDeadlines, nextDeadlineWords } from "../_lib/filings";
import { isOfManagers, managersFilterWords, type ManagersFilter } from "../_lib/managersFilter";
import { LIST_STATES, STAGE_OPTIONS, compareMarks, compareStages, holdsContainer, isMine, isOnTheWater, showsState, stageWords, thisWeek } from "../_lib/masterJobState";
import { kgFromTons } from "../_lib/mblWeight";
import { billedWords, compareCostStates, costStateMarks, costStateText, COST_STATES } from "../_lib/costState";
import { MasterJobMarks, MasterJobStage } from "./MasterJobMarks";

// An empty cell reads "—", as in every list of the app.
const orDash = (v: string | null | undefined) => (v ? v : <span className={EMPTY}>—</span>);

// The load types as the title row's pills (the same ?load= filter the list always had).
const LOAD_PILLS = [{ key: "", label: "All load types" }, ...LOAD_TYPE_FILTER_OPTIONS.map((v) => ({ key: v, label: v }))];

type OpenMark = (id: string, mark: MasterJobItem["marks"][number]) => void;

interface MasterJobsListProps {
  masterJobs: MasterJobItem[];
  isLoading: boolean;
  isError: boolean;
  /** Why they could not be read, in words. */
  loadError: string | null;
  /** When the ones shown were read, if they could not be read again since. */
  staleSince: number | null;
  isFetching: boolean;
  onReload: () => void;
  onCreate: () => void;
  /** A mark was clicked: the master job opens where the mark is put right. */
  onOpenMark: OpenMark;
  /** Holds the list's page, sorting and ticks while a master job is open. */
  gridView: KeptGridView;
}

// The search, Active / Done, the load type, the ETD and ETA ranges and the quick picks live in the URL (?q=, ?state=,
// ?load=, ?etd=from,to, ?eta=from,to, ?water=1, ?mine=1, ?look=1) - and what Shipments → Managers narrows it to
// (?mode=, ?direction=, ?handledBy=); the
// column filters (Trade Direction, Shipping line and the rest) are the grid's own, kept for the
// browser tab. Either way a list left for a master job comes back as it was. It opens on the Active ones (D8).
type FilterKey = "q" | "state" | "load" | "etd" | "eta" | "water" | "mine" | "look" | ManagersFilter;

const byText = (a: string, b: string) => a.localeCompare(b);

/** A day typed in a range: as it is shown, or without the zeros (1.1.2027). */
const RANGE_FORMATS = ["DD.MM.YYYY", ...SHORT_DATE_FORMATS];

/** The Shipments grid's title and width for a field; `ownTitle` for one only the master job has, or whose name here is another. */
const asShipments = (key: string, ownTitle?: string) => {
  const col = COLUMN_MAP.get(key);
  return { title: ownTitle ?? col?.title ?? key, width: col?.width ?? 140 };
};

interface ColumnOptions {
  /** The title of a field the shipments do not have, or call otherwise (as MBL Details names it). */
  title?: string;
  /** Not shown until picked under Columns. */
  hidden?: boolean;
  /** A reference people read out (BoL, booking, release): even figures and a slashed zero. */
  code?: boolean;
  /** A number: right-aligned figures, sorted by the value this reads from the text ("1 000", "9,5"). */
  number?: (text: string) => string;
  /** The values the column's filter is picked from; a row passes only with the picked one exactly. */
  filterOptions?: string[];
}

function textColumn(key: string, get: (m: MasterJobItem) => string, o: ColumnOptions = {}): AppGridColumn<MasterJobItem> {
  const { number } = o;
  const figure = (m: MasterJobItem, read: (text: string) => string) => parseFloat(read(get(m))) || 0;
  return {
    key,
    ...asShipments(key, o.title),
    ...(o.hidden ? { defaultVisible: false } : {}),
    ...(o.number ? { align: "right" as const } : {}),
    ...(o.filterOptions ? { filterOptions: o.filterOptions, exactFilter: true } : {}),
    text: (m) => get(m),
    // A number sorts by its value ("250" before "1000"), text by its letters.
    sorter: number ? (a, b) => figure(a, number) - figure(b, number) : (a, b) => byText(get(a), get(b)),
    render: (_, m) => {
      const v = get(m);
      if (!v) return orDash(v);
      // The table grows with its longest value (scroll max-content): a very long one stops here, whole on hover.
      return <span title={v} className={`block max-w-[320px] truncate ${o.code ? REF : o.number ? "tabular-nums" : ""}`}>{v}</span>;
    },
  };
}

/** A date as the Shipments grid shows it (DD.MM.YYYY), with its time after it where the field has one. */
function dateColumn(
  key: string,
  get: (m: MasterJobItem) => string | null,
  o: { hidden?: boolean; title?: string; time?: (m: MasterJobItem) => string } = {},
): AppGridColumn<MasterJobItem> {
  const moment = (m: MasterJobItem) => joinDateTime(get(m), o.time?.(m));
  const shown = (m: MasterJobItem) => {
    const [date, time] = moment(m).split(" ");
    return date ? [formatDate(date), time].filter(Boolean).join(" ") : "";
  };
  return {
    key,
    ...asShipments(key, o.title),
    ...(o.hidden ? { defaultVisible: false } : {}),
    text: shown,
    // By the day and the time shown with it: 08:30 before 12:00 of the same day.
    sorter: (a, b) => byText(moment(a), moment(b)),
    render: (_, m) => <span className="tabular-nums whitespace-nowrap">{orDash(shown(m))}</span>,
  };
}

const inRange = (day: string | null, [from, to]: [from: string, to: string]): boolean => (!from || (!!day && day >= from)) && (!to || (!!day && day <= to));

interface RangeFilterProps {
  /** "ETD", "ETA". */
  name: string;
  range: [from: string, to: string];
  onChange: (param: string) => void;
}

function RangeFilter({ name, range: [from, to], onChange }: RangeFilterProps) {
  return (
    <DatePicker.RangePicker
      className="w-56"
      placeholder={[`${name} from`, `${name} to`]}
      format={RANGE_FORMATS}
      aria-label={name}
      value={from || to ? [from ? dayjs(from) : null, to ? dayjs(to) : null] : null}
      onChange={(range) => onChange(range && (range[0] || range[1]) ? `${range[0]?.format("YYYY-MM-DD") ?? ""},${range[1]?.format("YYYY-MM-DD") ?? ""}` : "")}
    />
  );
}

/** One of the master job's people, as the Shipments grid has them: shown by name, found by the name or the e-mail. */
function personColumn(key: string, get: (m: MasterJobItem) => string, names: PeopleNames, shown = false): AppGridColumn<MasterJobItem> {
  return {
    key,
    ...asShipments(key),
    defaultVisible: shown,
    text: (m) => personText(get(m), names),
    sorter: (a, b) => byText(nameOf(get(a), names), nameOf(get(b), names)),
    render: (_, m) => <span title={emailBehind(get(m), names) || undefined}>{orDash(nameOf(get(m), names))}</span>,
  };
}


// Reads the address itself, so the grid's columns stay the same while the search is typed.
function MasterJobLink({ masterJob }: { masterJob: MasterJobItem }) {
  const searchParams = useSearchParams();
  return (
    // The row opens the same master job on click; without stopping the event here a
    // Ctrl/Cmd-click would open a new tab and also navigate this one.
    <Link
      href={`/master-jobs?${openParams(searchParams.toString(), masterJob.id).toString()}`}
      onClick={(e) => {
        e.stopPropagation();
        if (!isPlainClick(e)) return;
        e.preventDefault();
        goTo(openParams(window.location.search, masterJob.id));
      }}
      className={`${REF} font-semibold ${LINK}`}
    >
      {masterJob.mczNumber}
    </Link>
  );
}

/**
 * The Shipments grid's columns (AppGrid): one line each, a plain-text value for search,
 * column filters and export, and "—" for an empty cell. A field the shipments have too takes its
 * title and width from the Shipments grid's own column (lib/columnConfig), so both lists name it
 * the same way. `lines`: the shipping lines the master jobs have. `costs`: how far each one's costs are, once read.
 */
export function masterJobColumns(lines: string[], names: PeopleNames, onOpenMark: OpenMark, costs?: ReadonlyMap<string, MasterJobCostState>): AppGridColumn<MasterJobItem>[] {
  return [
    {
      key: "mczNumber",
      ...asShipments("masterJob"),
      // The MCZ stays frozen on the left while the rest scrolls.
      fixed: "left",
      text: (m) => m.mczNumber,
      // Also by the number it had before its Load Type gave it letters, as the main search finds it (MJ30-0146).
      matches: (m, typed) => matchesMczSearch(m.mczNumber, typed),
      sorter: (a, b) => compareMczNumbers(a.mczNumber, b.mczNumber),
      render: (_, m) => <MasterJobLink masterJob={m} />,
    },
    {
      key: "state",
      title: "Status",
      width: 140,
      text: stageWords,
      filterOptions: STAGE_OPTIONS,
      sorter: compareStages,
      render: (_, m) => <MasterJobStage masterJob={m} />,
    },
    {
      key: "costs",
      title: "Costs",
      width: 230,
      text: (m) => costStateText(costs?.get(m.id)),
      filterOptions: COST_STATES,
      sorter: (a, b) => compareCostStates(costs?.get(a.id), costs?.get(b.id)),
      render: (_, m) => {
        const state = costs?.get(m.id);
        if (!state) return orDash("");
        return (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {costStateMarks(state).map((mark) => (
              <Pill key={mark.text} tone={mark.tone}>{mark.text}</Pill>
            ))}
            <span className="text-[12px] text-slate-500">{billedWords(state)}</span>
          </span>
        );
      },
    },
    {
      key: "marks",
      title: "Needs a look",
      width: 300,
      text: (m) => m.marks.map((k) => k.text).join("; "),
      sorter: compareMarks,
      render: (_, m) =>
        m.marks.length > 0 ? <MasterJobMarks marks={m.marks} most={1} onOpen={(mark) => onOpenMark(m.id, mark)} /> : orDash(""),
    },
    {
      key: "nextDeadline",
      title: "Next deadline",
      width: 220,
      text: (m) => nextDeadlineWords(m.nextDeadline),
      sorter: compareNextDeadlines,
      render: (_, m) =>
        m.nextDeadline ? (
          <Pill tone={DUE_TONES[m.nextDeadline.state]} title={[formatDate(m.nextDeadline.date), m.nextDeadline.time].filter(Boolean).join(" ")}>
            {nextDeadlineWords(m.nextDeadline)}
          </Pill>
        ) : (
          orDash("")
        ),
    },
    textColumn("masterBolNumber", (m) => m.masterBolNumber, { code: true }),
    // By air a Full Load reads Single Shipment (and is filtered as one). A category, so a pill.
    {
      key: "loadType",
      ...asShipments("loadType"),
      text: (m) => loadTypeLabel(m.loadType, masterJobModeOf(m)),
      filterOptions: LOAD_TYPE_FILTER_OPTIONS,
      exactFilter: true,
      sorter: (a, b) => byText(loadTypeLabel(a.loadType, masterJobModeOf(a)), loadTypeLabel(b.loadType, masterJobModeOf(b))),
      render: (_, m) => (m.loadType ? <Pill tone="slate">{loadTypeLabel(m.loadType, masterJobModeOf(m))}</Pill> : orDash("")),
    },
    textColumn("tradeDirection", (m) => m.tradeDirection, { filterOptions: DROPDOWN_OPTIONS["Trade Direction"] }),
    // picked under Filters from the lines the master jobs have
    textColumn("shippingLine", (m) => m.shippingLine.trim(), { filterOptions: lines }),
    textColumn("vessel", (m) => m.vessel),
    textColumn("voyage", (m) => m.voyage),
    textColumn("pol", (m) => m.pol),
    textColumn("pod", (m) => m.pod),
    dateColumn("estimatedDeparture", (m) => m.estimatedDeparture),
    dateColumn("actualDeparture", (m) => m.actualDeparture),
    dateColumn("estimatedArrival", (m) => m.estimatedArrival),
    dateColumn("actualArrival", (m) => m.actualArrival),
    dateColumn("etaWarehouse", (m) => m.etaWarehouse),
    personColumn("personInCharge", (m) => m.personInCharge, names, true),
    {
      key: "shipmentCount",
      title: "Shipments",
      width: 100,
      align: "right",
      text: (m) => String(m.shipmentCount),
      sorter: (a, b) => a.shipmentCount - b.shipmentCount,
      render: (_, m) => <span className="tabular-nums">{m.shipmentCount}</span>,
    },
    // Every other field of the master job, shown when picked under Columns (and searched always).
    // Found by the search too: the containers on it and on its shipments, and the shipments' job numbers.
    { ...textColumn("containerNumber", (m) => m.containerNumbers.join(", "), { hidden: true, code: true }), matches: (m, typed) => holdsContainer(m.containerNumbers, typed) },
    textColumn("houseNumbers", (m) => m.houseNumbers.join(", "), { hidden: true, title: "Shipment Numbers", code: true }),
    textColumn("bookingNumber", (m) => m.bookingNumber, { hidden: true, code: true }),
    textColumn("shipper", (m) => m.shipper, { hidden: true }),
    textColumn("consignee", (m) => m.consignee, { hidden: true }),
    textColumn("freightMode", (m) => m.freightMode, { hidden: true, filterOptions: DROPDOWN_OPTIONS["Freight Mode"] }),
    textColumn("serviceName", (m) => m.serviceName, { hidden: true }),
    textColumn("incotermOrigin", (m) => m.incotermOrigin, { hidden: true }),
    textColumn("incotermDestination", (m) => m.incotermDestination, { hidden: true }),
    textColumn("destination", (m) => m.destination, { hidden: true }),
    textColumn("hub", (m) => m.hub, { hidden: true }),
    textColumn("masterBolType", (m) => m.masterBolType, { hidden: true }),
    textColumn("equipment", (m) => m.equipment, { hidden: true, title: "Equipment" }),
    // The carrier's release, by the names MBL Details gives it: the shipments have their own.
    ...RELEASE_ROWS.map(({ key, label }) => dateColumn(key, (m) => m[key], { hidden: true, title: label })),
    dateColumn("closingDate", (m) => m.closingDate, { hidden: true, time: (m) => m.closingTime }),
    dateColumn("vgmClosing", (m) => m.vgmClosing, { hidden: true, time: (m) => m.vgmClosingTime }),
    dateColumn("siClosing", (m) => m.siClosing, { hidden: true, time: (m) => m.siClosingTime }),
    dateColumn("amsDeadline", (m) => m.amsDeadline, { hidden: true, time: (m) => m.amsDeadlineTime }),
    dateColumn("isfDeadline", (m) => m.isfDeadline, { hidden: true, time: (m) => m.isfDeadlineTime }),
    textColumn("releaseReference", (m) => m.releaseReference, { hidden: true, code: true }),
    textColumn("releaseDepot", (m) => m.releaseDepot, { hidden: true }),
    textColumn("redeliveryReference", (m) => m.redeliveryReference, { hidden: true, code: true }),
    textColumn("redeliveryDepot", (m) => m.redeliveryDepot, { hidden: true }),
    textColumn("supplierPic", (m) => m.supplierPic, { hidden: true }),
    // The MBL's own cargo totals, as the shipments' columns name them.
    textColumn("pcs", (m) => m.pcs, { hidden: true, number: normalizeMoneyInput }),
    textColumn("typeOfPackages", (m) => m.typeOfPackages, { hidden: true }),
    // In kg, as the Shipments grid shows it; the master job keeps tons.
    textColumn("totalWeightTons", (m) => kgFromTons(m.totalWeightTons), { hidden: true, number: normalizeMoneyInput }),
    textColumn("totalVolumeCbm", (m) => m.totalVolumeCbm, { hidden: true, number: volumeInputText }),
    personColumn("holidayCover", (m) => m.holidayCover, names),
    personColumn("createdBy", (m) => m.createdBy, names),
    {
      key: "createdOn",
      ...asShipments("createdOn"),
      defaultVisible: false,
      text: (m) => formatDateTime(m.createdAt),
      sorter: (a, b) => byText(a.createdAt, b.createdAt),
      render: (_, m) => <span className="tabular-nums whitespace-nowrap">{formatDateTime(m.createdAt)}</span>,
    },
  ];
}

export function MasterJobsList({ masterJobs, isLoading, isError, loadError, staleSince, isFetching, onReload, onCreate, onOpenMark, gridView }: MasterJobsListProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const get = (key: FilterKey) => searchParams.get(key) ?? "";
  const load = get("load");
  const state = get("state");
  const etd = get("etd");
  const eta = get("eta");
  const water = !!get("water");
  const mine = !!get("mine");
  const look = !!get("look");
  const [mode, direction, handledBy] = [get("mode"), get("direction"), get("handledBy")];
  const { user } = useAuth();
  const email = user?.email ?? "";
  const names = usePeopleNames();
  const week = thisWeek(businessToday());
  // The box holds what is typed until the address has it (_lib/listAddress), then follows the address.
  const urlQuery = get("q");
  const [typed, setTyped] = useState<string | null>(null);
  const query = typed ?? urlQuery;
  useEffect(() => {
    setTyped((text) => boxText(text, urlQuery, new URLSearchParams(window.location.search).get("q") ?? ""));
  }, [searchParams, urlQuery, typed]);

  // Written into the address at once, from the address as it is now: two changes in a row both stay, however slow the
  // server is (MJ30-0144).
  const setFilter = (key: FilterKey, value: string) => replaceSearchParams(pathname, { [key]: value });

  // "Clear filters" starts the pickers afresh: a range typed in it, with the cursor still there, was otherwise
  // handed in by the picker as it lost focus, after the clear, and the filter came back (SHP-2605). A change from a
  // picker that was cleared away is not taken.
  const pickerGeneration = useRef(0);
  const [picker, setPicker] = useState(0);
  const clearFilters = () => {
    pickerGeneration.current += 1;
    setPicker(pickerGeneration.current);
    setTyped(null);
    replaceQuery(pathname, new URLSearchParams());
  };

  const lines = useMemo(
    () => [...new Set(masterJobs.map((m) => m.shippingLine.trim()).filter(Boolean))].sort(byText),
    [masterJobs],
  );

  const rows = useMemo(() => {
    const [etdDays, etaDays] = [dayRange(etd), dayRange(eta)];
    // The search itself is the grid's (it reads every column, the hidden ones too); the page
    // keeps its text in the URL.
    return masterJobs.filter(
      (m) =>
        showsState(state, m.state) &&
        (!load || loadTypeLabel(m.loadType, masterJobModeOf(m)) === load) &&
        (!water || isOnTheWater(m)) &&
        (!mine || isMine(m, email)) &&
        (!look || m.marks.length > 0) &&
        isOfManagers(m, { mode, direction, handledBy }) &&
        inRange(m.estimatedDeparture, etdDays) &&
        inRange(m.estimatedArrival, etaDays),
    );
  }, [masterJobs, state, load, water, mine, look, mode, direction, handledBy, email, etd, eta]);

  // Of the Active, the Done or all of them, whatever else is filtered: one more filter asks for nothing again.
  const costIds = useMemo(() => masterJobs.filter((m) => showsState(state, m.state)).map((m) => m.id), [masterJobs, state]);
  const { data: costs, error: costsError } = useMasterJobCostStates(costIds);
  // The same columns from one render to the next: the grid keeps each row's text for the search by them.
  const columns = useMemo(() => masterJobColumns(lines, names, onOpenMark, costs), [lines, names, onOpenMark, costs]);
  // Once, in the first render: before the grid's own effect reads the layout.
  useState(() => placeNewColumnsHere(columns));

  const filtered = !!(urlQuery.trim() || state || load || etd || eta || water || mine || look || mode || direction || handledBy);
  /** Taken from the address as it is now, as every filter is. */
  const pickers: { key: FilterKey; value: string; on: boolean; label: string; title: string }[] = [
    { key: "eta", value: week, on: eta === week, label: "This week", title: "ETA this week, Monday to Sunday" },
    { key: "water", value: "1", on: water, label: "On the water", title: "Left and not arrived yet" },
    { key: "mine", value: "1", on: mine, label: "My master jobs", title: "You are in Handled By or Holiday Cover" },
    { key: "look", value: "1", on: look, label: "Needs a look", title: "With a mark under Needs a look" },
    // Only from Shipments → Managers' links: there while on, a click takes it off.
    ...managersFilterWords({ mode, direction, handledBy }, names).map((f) => ({ ...f, value: "", on: true, title: "Click to take this filter off" })),
  ];

  // With master jobs there, an empty list is a filtered one (the URL's or the grid's column filters).
  let emptyText: ReactNode = masterJobs.length > 0 ? "No master jobs match these filters." : "No master jobs yet - create the first one with New Master Job.";
  if (masterJobs.length > 0 && state !== "all") {
    emptyText = (
      <>
        No {state === "done" ? "Done" : "Active"} master jobs match these filters.{" "}
        <button type="button" className={`${LINK} bg-transparent border-0 p-0 cursor-pointer`} onClick={() => setFilter("state", "all")}>
          Look in all of them
        </button>
      </>
    );
  }
  // A list that is still being read is not an empty one, and neither is one that could not be read.
  if (isLoading) emptyText = "Loading master jobs…";
  if (isError && masterJobs.length === 0) emptyText = <LoadFailed what="the master jobs" error={loadError} onRetry={onReload} />;

  return (
    // The app's list page, built on its grid (AppGrid), the same as the Shipments grid: the title
    // with the load-type pills, the toolbar card (New Master Job on the left, the search in the
    // middle, the filters, column filters, columns and export on the right), the table with row
    // selection, and the rows-per-page / pagination bar.
    <>
    {staleSince !== null && (
      <div className="mb-4">
        <StaleNotice since={staleSince} onRetry={onReload} retrying={isFetching} />
      </div>
    )}
    {costsError && <p className={`mt-0 mb-3 ${HINT}`}>The Costs column could not be read: {apiErrorMessage(costsError)}</p>}
    {/* The grid is wider than any paper, which cut it off without a word. */}
    <p className={`hidden print:block mt-0 mb-3 ${HINT}`}>Only the columns that fit on the page are printed. For all of them use Export.</p>
    <AppGrid<MasterJobItem>
      title="Master Jobs"
      headerExtra={
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div role="group" aria-label="Active or done">
            <PillTabs tabs={LIST_STATES} active={LIST_STATES.find((s) => s.key === state)?.key ?? ""} onChange={(v) => setFilter("state", v)} />
          </div>
          <div role="group" aria-label="Filter by load type">
            <PillTabs tabs={LOAD_PILLS} active={load} onChange={(v) => setFilter("load", v)} />
          </div>
          <div role="group" aria-label="Quick picks" className="flex flex-wrap items-center gap-2">
            {pickers.map((p) => (
              <PillTabs key={p.key} tabs={[p]} active={p.on ? p.key : ("" as typeof p.key)} onChange={() => setFilter(p.key, p.on ? "" : p.value)} />
            ))}
          </div>
        </div>
      }
      actions={
        <button type="button" onClick={onCreate} className={BTN_PRIMARY}>
          <PlusOutlined />
          New Master Job
        </button>
      }
      searchPlaceholder="Search master jobs..."
      search={query}
      onSearchChange={(text) => {
        setTyped(text);
        setFilter("q", text);
      }}
      filters={
        <>
          {/* A change from a picker that was cleared away is not taken. */}
          {(["etd", "eta"] as const).map((key) => (
            <RangeFilter
              key={`${key}-${picker}`}
              name={key.toUpperCase()}
              range={dayRange(get(key))}
              onChange={(param) => {
                if (picker === pickerGeneration.current) setFilter(key, param);
              }}
            />
          ))}
          {/* A square button, as on Invoicing, so setting a filter keeps the bar on one row. */}
          {filtered && (
            <Tooltip title="Clear filters">
              <button
                type="button"
                aria-label="Clear filters"
                onClick={clearFilters}
                className={TOOLBAR_BUTTON_CLASS}
              >
                <ClearOutlined />
              </button>
            </Tooltip>
          )}
        </>
      }
      columns={columns}
      rows={rows}
      allRows={masterJobs}
      rowKey={(m) => m.id}
      loading={isLoading}
      loadFailed={isError}
      onRowClick={(m) => goTo(openParams(window.location.search, m.id))}
      keptView={gridView}
      storageKey={LIST_STORAGE_KEY}
      exportFilePrefix="master-jobs"
      emptyText={emptyText}
      noMatchText={emptyText}
      resetKey={searchParams.toString()}
      rememberFilters
    />
    </>
  );
}

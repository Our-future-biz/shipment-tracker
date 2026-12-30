"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { DatePicker, Tooltip } from "antd";
import { ClearOutlined, LoadingOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { AppGrid, type AppGridColumn, type KeptGridView } from "@/components/AppGrid";
import { StaleNotice } from "@/components/finance/StaleNotice";
import { LoadFailed } from "@/components/LoadFailed";
import { TOOLBAR_BUTTON_CLASS } from "@/components/gridFilters";
import { COLUMN_MAP, DROPDOWN_OPTIONS, joinDateTime } from "@/lib/columnConfig";
import { SHORT_DATE_FORMATS, formatDate, formatDateTime } from "@/lib/date";
import { LOAD_TYPE_FILTER_OPTIONS, loadTypeLabel } from "@/lib/enums";
import { masterJobModeOf } from "../_lib/masterJobWords";
import { compareMczNumbers, matchesMczSearch } from "@/lib/mcz";
import { normalizeMoneyInput, volumeInputText } from "@/lib/money";
import { emailBehind, nameOf, personText, type PeopleNames } from "@/lib/personNames";
import { isPlainClick, replaceQuery, replaceSearchParams } from "@/lib/urlParams";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import type { MasterJobItem } from "@/hooks/useMasterJobs";
import { PillTabs } from "@/components/SectionCard";
import { Pill } from "@/components/Pill";
import { BTN_PRIMARY, EMPTY, HINT, LINK, REF } from "@/styles/ui";
import { boxText, etdRange, goTo, openParams } from "../_lib/listAddress";
import { kgFromTons } from "../_lib/mblWeight";

// An empty cell reads "—", as in every list of the app.
const orDash = (v: string | null | undefined) => (v ? v : <span className={EMPTY}>—</span>);

// The load types as the title row's pills (the same ?load= filter the list always had).
const LOAD_PILLS = [{ key: "", label: "All" }, ...LOAD_TYPE_FILTER_OPTIONS.map((v) => ({ key: v, label: v }))];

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
  creating: boolean;
  onCreate: () => void;
  /** Holds the list's page, sorting and ticks while a master job is open. */
  gridView: KeptGridView;
}

// The search, the load type and the ETD range live in the URL (?q=, ?load=, ?etd=from,to); the
// column filters (Trade Direction, Shipping line and the rest) are the grid's own, kept for the
// browser tab. Either way a list left for a master job comes back as it was. As on Shipments, the
// toolbar holds one quick filter (the ETD range); the others are under Filters.
type FilterKey = "q" | "load" | "etd";

const byText = (a: string, b: string) => a.localeCompare(b);

/** An ETD typed in the range: as it is shown, or without the zeros (1.1.2027). */
const ETD_FORMATS = ["DD.MM.YYYY", ...SHORT_DATE_FORMATS];

/** The Shipments grid's title and width for a field; one only the master job has takes `ownTitle`. */
const asShipments = (key: string, ownTitle?: string) => {
  const col = COLUMN_MAP.get(key);
  return { title: col?.title ?? ownTitle ?? key, width: col?.width ?? 140 };
};

interface ColumnOptions {
  /** The title of a field the shipments do not have (as MBL Details names it). */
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
  o: { hidden?: boolean; time?: (m: MasterJobItem) => string } = {},
): AppGridColumn<MasterJobItem> {
  const moment = (m: MasterJobItem) => joinDateTime(get(m), o.time?.(m));
  const shown = (m: MasterJobItem) => {
    const [date, time] = moment(m).split(" ");
    return date ? [formatDate(date), time].filter(Boolean).join(" ") : "";
  };
  return {
    key,
    ...asShipments(key),
    ...(o.hidden ? { defaultVisible: false } : {}),
    text: shown,
    // By the day and the time shown with it: 08:30 before 12:00 of the same day.
    sorter: (a, b) => byText(moment(a), moment(b)),
    render: (_, m) => <span className="tabular-nums whitespace-nowrap">{orDash(shown(m))}</span>,
  };
}

/** One of the master job's people, as the Shipments grid has them: shown by name, found by the name or the e-mail. */
function personColumn(key: string, get: (m: MasterJobItem) => string, names: PeopleNames): AppGridColumn<MasterJobItem> {
  return {
    key,
    ...asShipments(key),
    defaultVisible: false,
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
 * the same way. `lines`: the shipping lines the master jobs have.
 */
export function masterJobColumns(lines: string[], names: PeopleNames): AppGridColumn<MasterJobItem>[] {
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
    dateColumn("originalsReceivedDate", (m) => m.originalsReceivedDate, { hidden: true }),
    dateColumn("telexReleaseReceivedDate", (m) => m.telexReleaseReceivedDate, { hidden: true }),
    dateColumn("deliveryOrderDate", (m) => m.deliveryOrderDate, { hidden: true }),
    dateColumn("etaWarehouse", (m) => m.etaWarehouse, { hidden: true }),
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
    personColumn("personInCharge", (m) => m.personInCharge, names),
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

export function MasterJobsList({ masterJobs, isLoading, isError, loadError, staleSince, isFetching, onReload, creating, onCreate, gridView }: MasterJobsListProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const get = (key: FilterKey) => searchParams.get(key) ?? "";
  const load = get("load");
  const [etdFrom, etdTo] = etdRange(get("etd"));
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

  // "Clear filters" starts the ETD picker afresh: a range typed in it, with the cursor still there, was otherwise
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

  const rows = useMemo(
    () =>
      // The search itself is the grid's (it reads every column, the hidden ones too); the page
      // keeps its text in the URL.
      masterJobs.filter((m) => {
        if (load && loadTypeLabel(m.loadType, masterJobModeOf(m)) !== load) return false;
        if (etdFrom && (!m.estimatedDeparture || m.estimatedDeparture < etdFrom)) return false;
        if (etdTo && (!m.estimatedDeparture || m.estimatedDeparture > etdTo)) return false;
        return true;
      }),
    [masterJobs, load, etdFrom, etdTo],
  );

  const names = usePeopleNames();
  // The same columns from one render to the next: the grid keeps each row's text for the search by them.
  const columns = useMemo(() => masterJobColumns(lines, names), [lines, names]);

  const filtered = !!(urlQuery.trim() || load || etdFrom || etdTo);

  // With master jobs there, an empty list is a filtered one (the URL's or the grid's column filters).
  let emptyText: ReactNode = masterJobs.length > 0 ? "No master jobs match these filters." : "No master jobs yet - create the first one with New Master Job.";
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
    {/* The grid is wider than any paper, which cut it off without a word. */}
    <p className={`hidden print:block mt-0 mb-3 ${HINT}`}>Only the columns that fit on the page are printed. For all of them use Export.</p>
    <AppGrid<MasterJobItem>
      title="Master Jobs"
      headerExtra={
        <div role="group" aria-label="Filter by load type">
          <PillTabs tabs={LOAD_PILLS} active={load} onChange={(v) => setFilter("load", v)} />
        </div>
      }
      actions={
        <button type="button" onClick={onCreate} disabled={creating} className={BTN_PRIMARY}>
          {creating ? <LoadingOutlined /> : <PlusOutlined />}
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
          <DatePicker.RangePicker
            key={picker}
            className="w-56"
            placeholder={["ETD from", "ETD to"]}
            format={ETD_FORMATS}
            aria-label="ETD"
            value={etdFrom || etdTo ? [etdFrom ? dayjs(etdFrom) : null, etdTo ? dayjs(etdTo) : null] : null}
            onChange={(range) => {
              if (picker !== pickerGeneration.current) return;
              setFilter(
                "etd",
                range && (range[0] || range[1])
                  ? `${range[0]?.format("YYYY-MM-DD") ?? ""},${range[1]?.format("YYYY-MM-DD") ?? ""}`
                  : "",
              );
            }}
          />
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
      storageKey="master-jobs"
      exportFilePrefix="master-jobs"
      emptyText={emptyText}
      resetKey={searchParams.toString()}
      rememberFilters
    />
    </>
  );
}

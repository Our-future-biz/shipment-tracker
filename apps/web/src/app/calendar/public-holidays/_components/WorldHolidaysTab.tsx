"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button, DatePicker, Input, Popconfirm, Segmented, Select, Tooltip } from "antd";
import { Table } from "@/components/Table";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { DeleteOutlined, SearchOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { usePublicHolidays } from "@/hooks/usePublicHolidays";
import { useMyCountryChoice } from "@/hooks/useMyCountries";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { LoadFailed } from "@/components/LoadFailed";
import { formatDate, formatDateTime } from "@/lib/date";
import { ALL_COUNTRIES_MARK, offeredCountries, pickerPlaceholder, pickerValue } from "@/app/calendar/_lib/countryChoice";
import { CARD, HINT, ICON_BTN_GHOST } from "@/styles/ui";
import { byFirstDate, byName, type HolidayFilters, type HolidayItem, listedCountries, ofMyCountries, passesFilters, plural } from "../_lib/holidays";
import { HolidayAlerts } from "./HolidayAlerts";
import { dateCell, textCell } from "./holidayCells";

// Blanks last, whichever way the column is sorted: most rows have no regional holiday.
const byText = (k: keyof HolidayItem) => (a: HolidayItem, b: HolidayItem, order?: "ascend" | "descend" | null) => {
  const [x, y] = [a[k], b[k]];
  if (!x || !y) return (x ? -1 : y ? 1 : 0) * (order === "descend" ? -1 : 1);
  return byName(x, y);
};

/** The code as the app knows it; a country it does not know is marked, as no lead time counts its holidays. */
const codeCell = (_: unknown, h: HolidayItem): ReactNode =>
  h.knownCode ? (
    <span className="tabular-nums">{h.knownCode}</span>
  ) : (
    <Tooltip title="The app does not know this country, so working days and lead times don't count the holiday.">
      <span className="text-amber-700 font-semibold">{h.countryCode || "Not known"}</span>
    </Tooltip>
  );

/** An end date; one before the start (saved before that was refused) is marked, as it counts as one day. */
const endCell = (start: string, end: string): ReactNode =>
  start && end && end < start ? (
    <Tooltip title="Before the start date, so the holiday counts as one day. Delete the row and upload it corrected.">
      <span className="text-red-600 font-semibold tabular-nums">{formatDate(end)}</span>
    </Tooltip>
  ) : (
    dateCell(end)
  );

const nationalPart = (h: HolidayItem) => h.nationalHoliday && `${h.nationalHoliday}${h.nationalStart ? ` (${formatDate(h.nationalStart)})` : ""}`;
const regionalPart = (h: HolidayItem) => h.regionalHoliday && `${h.regionalHoliday}${h.regionalStart ? ` (${formatDate(h.regionalStart)})` : ""}`;

const NO_FILTERS: HolidayFilters = { search: "", countries: [], kind: "all", from: "", to: "" };

interface WorldHolidaysTabProps {
  items: HolidayItem[];
  loading: boolean;
  /** Why the list could not be read; null when it was */
  loadError: string | null;
  onReload: () => void;
  /** Whether the user may delete holidays (managers; the server refuses anyone else). */
  canManage: boolean;
}

export function WorldHolidaysTab({ items: allItems, loading, loadError, onReload, canManage }: WorldHolidaysTabProps) {
  const toast = useToast();
  const { deleteHoliday } = usePublicHolidays();
  const narrow = useNarrowWindow();
  // The countries the user cares about (kept on their account and read as the year calendar reads
  // them): the cards and the table show only theirs, until "All countries" is chosen for a look. A
  // user who never picked gets the calendar's default - the company's countries, else Germany - not
  // every country (mock council R21).
  const { choice, countries: myCountries, pick, ready, failed, isSaving } = useMyCountryChoice(allItems);
  const [showAll, setShowAll] = useState(false);
  const allCountries = useMemo(() => offeredCountries(listedCountries(allItems), choice), [allItems, choice]);
  const items = useMemo(() => (showAll ? allItems : ofMyCountries(allItems, myCountries)), [allItems, myCountries, showAll]);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [paging, setPaging] = useState({ page: 1, size: 50 });
  // Another choice of rows starts on its first page.
  const toFirstPage = () => setPaging((p) => ({ ...p, page: 1 }));
  const filterBy = (change: Partial<HolidayFilters>) => {
    setFilters((f) => ({ ...f, ...change }));
    toFirstPage();
  };
  const switchShowAll = (all: boolean) => {
    setShowAll(all);
    toFirstPage();
  };
  const pickMyCountries = (next: string[]) => {
    switchShowAll(false);
    void pick(allCountries, next);
  };

  const handleDelete = (id: string) => deleteHoliday(id).catch((err) => toast.error(`Could not delete the holiday: ${apiErrorMessage(err)}`));

  const countryOptions = useMemo(() => listedCountries(items).map((c) => ({ value: c, label: c })), [items]);

  const filtered = useMemo(() => items.filter((h) => passesFilters(h, filters)).sort(byFirstDate), [items, filters]);

  const filtering = !!(filters.search.trim() || filters.countries.length || filters.kind !== "all" || filters.from || filters.to);
  // Only a list that was read has a count.
  const known = !loading && !(loadError && !allItems.length);
  const emptyText = loading
    ? "Loading…"
    : loadError
      ? "The list could not be loaded."
      : items.length
        ? "No holiday matches the filters."
        : allItems.length
          ? "None of your countries has a holiday in the list."
          : canManage
            ? "No holidays yet — add them in the Upload tab."
            : "No holidays yet — a manager adds them.";

  const columns: ColumnsType<HolidayItem> = [
    { title: "Country", dataIndex: "countryName", width: 160, fixed: narrow ? undefined : "left", sorter: byText("countryName"), render: (v: string) => <span className="font-semibold">{textCell(v)}</span> },
    { title: "Country code", dataIndex: "knownCode", width: 110, sorter: byText("knownCode"), render: codeCell },
    { title: "National holiday", dataIndex: "nationalHoliday", width: 220, sorter: byText("nationalHoliday"), render: textCell },
    { title: "National start date", dataIndex: "nationalStart", width: 140, sorter: byText("nationalStart"), render: dateCell },
    { title: "National end date", dataIndex: "nationalEnd", width: 140, sorter: byText("nationalEnd"), render: (_: unknown, h) => endCell(h.nationalStart, h.nationalEnd) },
    { title: "Regional holiday", dataIndex: "regionalHoliday", width: 220, sorter: byText("regionalHoliday"), render: textCell },
    { title: "Regional start date", dataIndex: "regionalStart", width: 140, sorter: byText("regionalStart"), render: dateCell },
    { title: "Regional end date", dataIndex: "regionalEnd", width: 140, sorter: byText("regionalEnd"), render: (_: unknown, h) => endCell(h.regionalStart, h.regionalEnd) },
    { title: "Region(s) / subdivision(s)", dataIndex: "regions", width: 260, sorter: byText("regions"), render: textCell },
    {
      title: "Added",
      dataIndex: "createdAt",
      width: 260,
      sorter: byText("createdAt"),
      render: (_: unknown, h) => (
        <div className="leading-5">
          <div className="tabular-nums">{formatDateTime(h.createdAt)}</div>
          {(h.createdByName || h.source) && <div className={`${HINT} break-words`}>{[h.createdByName, h.source].filter(Boolean).join(" · ")}</div>}
        </div>
      ),
    },
    // Deleting is for managers only, as the upload is.
    ...(canManage
      ? [
          {
            title: "",
            key: "actions",
            width: 56,
            fixed: narrow ? undefined : ("right" as const),
            render: (_: unknown, h: HolidayItem) => (
              <Popconfirm
                title={`Delete ${nationalPart(h) || regionalPart(h)}, ${h.countryName}?`}
                description={
                  <div className="max-w-[320px]">
                    {nationalPart(h) && regionalPart(h) && <>The row also holds the regional holiday {regionalPart(h)}: it is deleted with it. </>}
                    Only uploading it again brings it back.
                  </div>
                }
                okText="Delete"
                okButtonProps={{ danger: true }}
                onConfirm={() => handleDelete(h.id)}
              >
                <button type="button" aria-label="Delete holiday" className={ICON_BTN_GHOST}>
                  <DeleteOutlined />
                </button>
              </Popconfirm>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-5">
      {loadError && <LoadFailed what="the holidays" error={loadError} onRetry={onReload} />}
      {failed && <LoadFailed what={failed.what} error={failed.error} onRetry={failed.retry} />}
      <div className={`${CARD} flex flex-wrap items-center gap-3 px-4 py-3`}>
        <span className="text-[13px] font-semibold text-slate-900">My countries</span>
        <Select
          mode="multiple"
          allowClear
          showSearch
          placeholder={pickerPlaceholder(choice)}
          value={pickerValue(choice)}
          onChange={pickMyCountries}
          options={[{ value: ALL_COUNTRIES_MARK, label: "All countries" }, ...allCountries.map((c) => ({ value: c, label: c }))]}
          maxTagCount="responsive"
          className="w-full md:w-auto md:min-w-[280px] max-w-[560px] md:flex-1"
          disabled={!ready}
          loading={isSaving}
          aria-label="My countries"
        />
        {ready && myCountries !== null && (
          <Segmented<"mine" | "all">
            value={showAll ? "all" : "mine"}
            onChange={(v) => switchShowAll(v === "all")}
            options={[
              { value: "mine", label: myCountries.length ? `My countries (${myCountries.length})` : "Czech holidays" },
              { value: "all", label: "All countries" },
            ]}
          />
        )}
        <span className="text-[12px] text-slate-500 basis-full">
          Only these countries&apos; holidays show on this page and in the year calendar (which always shows the Czech ones), on every browser you sign in with.
          {choice.kind === "default" && " Until you pick, they are your company's countries (or Germany)."}
          {" "}Take them all out for the Czech holidays only, or pick &ldquo;All countries&rdquo;.
        </span>
      </div>

      <HolidayAlerts items={allItems} countries={showAll ? null : myCountries} loading={loading} failed={!known && !loading} />

      <div className={`${CARD} overflow-clip`}>
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-slate-400" />}
            placeholder="Search holiday, country, region…"
            value={filters.search}
            onChange={(e) => filterBy({ search: e.target.value })}
            className="w-full md:w-[280px]"
          />
          <Select
            mode="multiple"
            allowClear
            showSearch
            placeholder="All countries"
            value={[...filters.countries]}
            onChange={(countries) => filterBy({ countries })}
            aria-label="Country"
            options={countryOptions}
            maxTagCount="responsive"
            className="w-full md:w-auto md:min-w-[220px] max-w-[420px]"
          />
          <Select<HolidayFilters["kind"]>
            value={filters.kind}
            onChange={(kind) => filterBy({ kind })}
            className="w-[170px]"
            aria-label="National or regional"
            options={[
              { value: "all", label: "National & regional" },
              { value: "national", label: "National only" },
              { value: "regional", label: "Regional only" },
            ]}
          />
          {/* Two fields, not antd's period field: typed dates with the end before the start left it with a mix of the old and new ones. */}
          {(["from", "to"] as const).map((side) => (
            <DatePicker
              key={side}
              value={filters[side] ? dayjs(filters[side]) : null}
              onChange={(day) => filterBy({ [side]: day?.format("YYYY-MM-DD") ?? "" })}
              format={["DD.MM.YYYY", "D.M.YYYY"]}
              placeholder={side === "from" ? "From" : "To"}
              aria-label={side === "from" ? "Holidays from" : "Holidays to"}
              status={filters.from && filters.to && filters.from > filters.to ? "error" : undefined}
              className="w-[140px]"
            />
          ))}
          {filters.from && filters.to && filters.from > filters.to && <span className="text-[12px] text-red-600">The From date is after the To date.</span>}
          {filtering && (
            <Button
              type="link"
              onClick={() => filterBy(NO_FILTERS)}
            >
              Clear filters
            </Button>
          )}
          <div className="flex-1" />
          <span className="text-[13px] text-slate-500">
            {!known ? "" : filtering ? `${filtered.length} of ${plural(items.length, "row")}` : plural(items.length, "row")}
            {known && items.length !== allItems.length && <span className="text-slate-400"> (of {allItems.length} in all countries)</span>}
          </span>
        </div>
        <Table<HolidayItem>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={filtered}
          columns={columns}
          scroll={{ x: 1860 }}
          // antd's own hint covers the titles; only the arrows bring it up.
          showSorterTooltip={{ target: "sorter-icon" }}
          onChange={(_page, _filters, _sorter, { action }) => action === "sort" && toFirstPage()}
          pagination={{
            current: paging.page,
            pageSize: paging.size,
            onChange: (page, size) => setPaging({ page, size }),
            showSizeChanger: true,
            pageSizeOptions: [25, 50, 100, 200],
            className: "!px-4",
          }}
          locale={{
            emptyText: <span className="text-[13px] text-slate-400">{emptyText}</span>,
          }}
        />
      </div>
    </div>
  );
}

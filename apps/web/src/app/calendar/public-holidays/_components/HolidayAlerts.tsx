"use client";

import { useState } from "react";
import { Modal } from "antd";
import { Table } from "@/components/Table";
import { CalendarFilled } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { Pill } from "@/components/Pill";
import { formatDate } from "@/lib/date";
import { CARD_TITLE, HINT, LINK } from "@/styles/ui";
import { periodHolidays } from "@/app/calendar/_lib/dayHolidays";
import { useBusinessToday } from "@/hooks/useBusinessToday";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { type HolidayItem, type Occurrence, weekOf } from "../_lib/holidays";
import { dash } from "./holidayCells";

// A card lists only the first few; the count shows the total and the link opens them all.
const VISIBLE_ROWS = 3;

type CardKey = "today" | "week";

// A card with a holiday in it takes its tone (red today, amber this week) in its frame, its
// header and the count; otherwise it is grey.
const CARDS: Record<CardKey, { title: string; empty: string; linkLabel: string; tone: { border: string; header: string; icon: string; count: string } }> = {
  today: {
    title: "Today's Holidays",
    empty: "No public holiday today.",
    linkLabel: "Click here to show all of today's holidays",
    tone: { border: "border-red-200", header: "bg-red-50", icon: "text-red-500", count: "text-red-600" },
  },
  week: {
    title: "This Week's Holidays",
    empty: "No public holiday this week.",
    linkLabel: "Click here to show all of this week's holidays",
    tone: { border: "border-amber-200", header: "bg-amber-50", icon: "text-amber-500", count: "text-amber-600" },
  },
};

const dateLabel = (o: Occurrence) => (o.start === o.end ? formatDate(o.start) : `${formatDate(o.start)} – ${formatDate(o.end)}`);

const countryColumn = {
  title: "Country",
  dataIndex: "country",
  width: 190,
  render: (_: unknown, o: Occurrence) => (
    <span className="font-semibold text-slate-900">
      {o.country}
      {o.countryCode && o.countryCode !== o.country && <span className="ml-1.5 text-[11px] tabular-nums text-slate-400">{o.countryCode}</span>}
    </span>
  ),
};

const holidayColumn = {
  title: "Holiday",
  dataIndex: "name",
  render: (_: unknown, o: Occurrence) => (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-slate-900">{o.name}</span>
      {/* Many regions wrap instead of pushing the date off the card. */}
      <Pill tone={o.kind === "National" ? "red" : "amber"} className="!whitespace-normal">{o.kind === "National" ? "National" : `Regional${o.regions ? `: ${o.regions}` : ""}`}</Pill>
    </div>
  ),
};

const dateColumn = {
  title: "Date",
  dataIndex: "start",
  width: 200,
  render: (_: unknown, o: Occurrence) => <span className="text-slate-700 tabular-nums">{dateLabel(o)}</span>,
};

const COLUMNS: ColumnsType<Occurrence> = [countryColumn, holidayColumn, dateColumn];
// On a phone there is no room for three: one under another.
const NARROW_COLUMNS: ColumnsType<Occurrence> = [
  {
    title: "Holiday",
    dataIndex: "name",
    render: (v: unknown, o: Occurrence) => (
      <div className="flex flex-col gap-1">
        {countryColumn.render(v, o)}
        {holidayColumn.render(v, o)}
        {dateColumn.render(v, o)}
      </div>
    ),
  },
];
const DIALOG_COLUMNS: ColumnsType<Occurrence> = [
  countryColumn,
  holidayColumn,
  dateColumn,
  { title: "Region(s)", dataIndex: "regions", render: (v: string) => v || dash },
];

// Public holidays today and this week in the user's countries and, always, the Czech ones (those set by
// law too, as the year calendar works them out), above the list so they cannot be missed — the same two-card look as Needs Attention on Shipments.
interface HolidayAlertsProps {
  items: HolidayItem[];
  /** The countries to show beside the Czech Republic; null for every one */
  countries: string[] | null;
  loading: boolean;
  /** The list could not be read: a card then says so instead of "none" */
  failed: boolean;
}

export function HolidayAlerts({ items, countries, loading, failed }: HolidayAlertsProps) {
  const [openCard, setOpenCard] = useState<CardKey | null>(null);
  const today = useBusinessToday();
  const narrow = useNarrowWindow();
  const week = weekOf(today);
  const lists: Record<CardKey, Occurrence[]> = {
    today: periodHolidays(items, countries, today, today),
    week: periodHolidays(items, countries, week.from, week.to),
  };

  const renderCard = (key: CardKey) => {
    const { title, empty, linkLabel, tone } = CARDS[key];
    const list = lists[key];
    const any = list.length > 0;
    return (
      <section className={`bg-white border rounded-xl shadow-sm overflow-clip ${any ? tone.border : "border-slate-200"}`}>
        <div className={`flex items-center gap-2.5 min-h-[42px] px-4 py-2 ${any ? tone.header : "bg-slate-50"}`}>
          <CalendarFilled className={any ? tone.icon : "text-slate-300"} />
          <h3 className={CARD_TITLE}>{title}</h3>
          <span
            className={`min-w-6 h-6 px-1.5 rounded-full flex items-center justify-center bg-white text-[13px] font-bold tabular-nums ${
              any ? tone.count : "text-slate-500"
            }`}
          >
            {loading ? "…" : failed ? "?" : list.length}
          </span>
          <span className={HINT}>
            {key === "today" ? formatDate(today) : `${formatDate(week.from)} – ${formatDate(week.to)}`}
          </span>
        </div>
        <Table<Occurrence>
          size="small"
          rowKey="key"
          showHeader={false}
          loading={loading}
          locale={{ emptyText: <span className="text-[13px] text-slate-400">{loading ? "Loading…" : failed ? "The list of holidays could not be loaded." : empty}</span> }}
          footer={
            list.length > VISIBLE_ROWS
              ? () => (
                  <button
                    type="button"
                    onClick={() => setOpenCard(key)}
                    className={`${LINK} p-0 border-none bg-transparent text-[13px] font-semibold cursor-pointer`}
                  >
                    {linkLabel}
                  </button>
                )
              : undefined
          }
          dataSource={list.slice(0, VISIBLE_ROWS)}
          columns={narrow ? NARROW_COLUMNS : COLUMNS}
          pagination={false}
        />
      </section>
    );
  };

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {renderCard("today")}
        {renderCard("week")}
      </div>
      <Modal
        open={!!openCard}
        onCancel={() => setOpenCard(null)}
        title={openCard ? CARDS[openCard].title : ""}
        footer={null}
        width={1000}
      >
        <Table<Occurrence>
          size="small"
          rowKey="key"
          dataSource={openCard ? lists[openCard] : []}
          columns={DIALOG_COLUMNS}
          pagination={false}
          scroll={{ x: 800, y: 520 }}
        />
      </Modal>
    </>
  );
}

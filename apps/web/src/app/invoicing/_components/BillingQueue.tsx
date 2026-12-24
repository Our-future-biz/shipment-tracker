"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Alert, Button, Drawer, Input, Tooltip } from "antd";
import { ClearOutlined, EditOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy } from "@dnd-kit/sortable";
import type { interfaces } from "@/lib/api/client";
import { DataTable } from "@/components/DataTable";
import { ListCapNotice } from "@/components/ListCapNotice";
import { DraggableHeaderCell } from "@/components/DraggableHeaderCell";
import { ColumnFiltersPopover, type StoredFilter } from "@/components/ColumnFiltersPopover";
import { ColumnPickerPopover } from "@/components/ColumnPickerPopover";
import { TOOLBAR_BUTTON_CLASS, storedGridFilters, withFilterId, type GridFilter } from "@/components/gridFilters";
import { btnPrimary } from "@/components/buttons";
import { CARD, PAGE_TITLE } from "@/styles/ui";
import { useDebounced } from "@/hooks/useDebounced";
import { useInvoiceQueue, type BillingQueueView } from "@/hooks/useInvoiceQueue";
import { useColumnPrefs, type ColumnViewScope } from "@/hooks/useColumnPrefs";
import { useColumnTemplates } from "@/hooks/useColumnTemplates";
import { useFilterTemplates } from "@/hooks/useFilterTemplates";
import { useAuth } from "@/lib/auth/AuthContext";
import { filtersFromSearchParams, writeFiltersToSearchParams } from "@/lib/filterSearchParams";
import {
  FIRST_QUEUE_COLUMN,
  QUEUE_COLUMN_META,
  QUEUE_DEFAULT_COLUMNS,
  arrangeQueueColumns,
  filterQueueRows,
  isQueueColumn,
  normalizeQueueColumns,
} from "../_lib/queueColumnModel";
import { queueColumns, queueRowInfo, type QueueRow } from "./queueColumns";
import { CreateInvoiceModal } from "./CreateInvoiceModal";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { DocumentsPanel } from "@/app/shipments/_components/DocumentsPanel";
import { ChatPanel } from "@/app/shipments/_components/ChatPanel";
import { SectionBackLink } from "@/components/SectionBackLink";

type View = BillingQueueView;
const VIEWS = ["all", "to_bill", "invoiced", "invoiced_charges_open", "unbilled_arrivals"] as const satisfies readonly View[];
const VIEW_COUNT: Record<View, keyof interfaces.BillingQueueCounts> = {
  all: "all",
  to_bill: "toBill",
  not_invoiced: "notInvoiced",
  invoiced: "invoiced",
  unbilled_arrivals: "unbilledArrivals",
  invoiced_charges_open: "invoicedChargesOpen",
};
const DEFAULT_VIEW: View = "all";
type QueueParam = "queue" | "q";
// The server searches by at most this many characters.
const SEARCH_MAX = 200;

// The user's columns and their order, kept per user in this browser as on Shipments; templates on the server.
const INVOICING_SCOPE = "invoicing";
const INVOICING_COLUMN_VIEW: ColumnViewScope = { scope: INVOICING_SCOPE, defaults: QUEUE_DEFAULT_COLUMNS };
const FIXED_QUEUE_COLUMNS = [FIRST_QUEUE_COLUMN];

// The stage tabs, set apart by thin lines.
const STAGE_TABS: { key: View; label: string; dividerBefore?: boolean; title?: string }[] = [
  // Owner's decision (a434fd85): released for billing or invoiced, cancelled ones left out - with To bill's
  // late-charge jobs too (Q9), a cancelled one among them (R10), as the server lists them (invoicingPredicate). The
  // unbilled arrivals are not released, so they are their own tab only.
  {
    key: "all",
    label: "All",
    title: "Released for billing or invoiced, every job with an invoice and a charge on no invoice, and every job whose invoice was credited and waits to be billed again - cancelled jobs left out, unless a charge added after their invoice waits",
  },
  // Q9: a job with an invoice and a charge added since is to bill, whatever its Shipment Status.
  {
    key: "to_bill",
    label: "To bill",
    dividerBefore: true,
    title: "Shipment Status Billing or Billed and not invoiced yet - and every job with a charge on no invoice after its invoice was issued or credited",
  },
  { key: "invoiced", label: "Invoiced", dividerBefore: true },
  // A check (P16): jobs that read Invoiced while a charge is still on no invoice - or a credit is
  // owed to the customer (M3), however long ago the job was invoiced. Its count is there only once
  // the tab is opened - it reads every invoiced job.
  {
    key: "invoiced_charges_open",
    label: "Invoiced, charges or credits open",
    title: "Marked Invoiced, not every charge on an invoice - or a credit owed to the customer",
  },
  // Not released by operations yet, so not to be invoiced from here: what finance chases. Named by what it
  // lists (user council B14): every job past its tax date - an import arrived, an export departed, a road
  // job delivered - not only arrivals.
  {
    key: "unbilled_arrivals",
    label: "Unbilled, tax date passed",
    dividerBefore: true,
    title: "Arrived (import), departed (export) or delivered (road, domestic), and Shipment Status not Billing yet",
  },
];

interface BillingQueueProps {
  onOpen: (shipmentId: string) => void;
}

/**
 * The first Invoicing page: the queue. "To bill" are the jobs operations released for billing
 * (Shipment Status "Billing") not invoiced yet, and every job with an issued invoice and a charge on
 * no invoice - or one whose invoice was credited - whatever its status (User Council B4, owner's answer Q9: a job may be invoiced before
 * Billing). "Invoiced" follows the Invoicing Status, "Unbilled, tax date passed" are jobs past their tax date
 * that operations hasn't released, and "All" is what is released for billing or invoiced - with To bill's
 * late-charge jobs - cancelled ones left out (owner's decision) unless a charge added after their invoice waits
 * (R10). The tab, search and filters are kept in
 * the URL, so Back from a job returns to the queue as it was left.
 */
export function BillingQueue({ onOpen }: BillingQueueProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const get = (k: QueueParam) => searchParams.get(k) ?? "";
  const rawView = get("queue");
  // the default tab is left out of the URL; anything unknown reads as the default
  const view: View = (VIEWS as readonly string[]).includes(rawView) ? (rawView as View) : DEFAULT_VIEW;

  // The one writer of the queue's URL (tab, search, filters), so no change can undo another.
  // history.replaceState changes the URL at once - Next keeps useSearchParams in step with it,
  // without a server round trip per keystroke - and each write starts from the URL as it is now,
  // not from the last render: a tab click right after typing keeps what was typed.
  const writeUrl = (change: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(window.location.search);
    change(p);
    const qs = p.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  };
  const setParams = (patch: Partial<Record<QueueParam, string>>) =>
    writeUrl((p) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v) p.set(k, v);
        else p.delete(k);
      }
    });
  const setView = (next: View) => setParams({ queue: next === DEFAULT_VIEW ? "" : next });

  // The box keeps what is typed; it follows the URL when that changes from outside (Back, or the
  // Invoicing menu item, which opens the page with no search).
  const urlQuery = get("q").slice(0, SEARCH_MAX);
  const [query, setQuery] = useState(urlQuery);
  const lastWritten = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery === lastWritten.current) return;
    lastWritten.current = urlQuery;
    setQuery(urlQuery);
  }, [urlQuery]);
  // search runs on the server (across all shipments), so wait until typing pauses
  const debounced = useDebounced(urlQuery.trim(), 300);
  const { rows, counts, truncated, notChecked, lateChargesNotRead, hasData, isFetching, isError, refetch } = useInvoiceQueue(view, debounced);
  const [createOpen, setCreateOpen] = useState(false);
  // The row's Documents and Chat drawers, as on Shipments
  const [docsJob, setDocsJob] = useState<{ id: string; jobNumber: string } | null>(null);
  const [chatJob, setChatJob] = useState<{ id: string; jobNumber: string } | null>(null);
  // Unread chat messages per shipment, for the red badge on the chat icon (same query as Shipments)
  const { data: unreadData } = useQuery({
    queryKey: ["shipment-comments", "unread"],
    queryFn: () => api.shipments.commentUnread(),
    refetchInterval: 30000,
  });
  const unreadBy = useMemo(() => new Map((unreadData?.unread ?? []).map((u) => [u.shipmentId, u.unread])), [unreadData]);

  // "Filter by column" rows, as on Customer Database: kept here as typed and copied to the URL as
  // ?f.<column>=<value> (one parameter per filter), so they survive opening a job and coming back.
  const urlFilters = useMemo(() => filtersFromSearchParams(searchParams, isQueueColumn), [searchParams]);
  const [shownFilters, setShownFilters] = useState<GridFilter[]>(() => urlFilters.map(withFilterId));
  // The ?f. part this page last wrote; only a change from elsewhere (Back, a link) replaces the rows.
  const writtenFilters = useRef(JSON.stringify(urlFilters));
  useEffect(() => {
    const fromUrl = JSON.stringify(urlFilters);
    if (fromUrl === writtenFilters.current) return;
    writtenFilters.current = fromUrl;
    setShownFilters(urlFilters.map(withFilterId));
  }, [urlFilters]);
  const activeFilters = useMemo(() => storedGridFilters(shownFilters), [shownFilters]);

  const handleFiltersChange = (next: GridFilter[]) => {
    setShownFilters(next);
    const active = storedGridFilters(next);
    writtenFilters.current = JSON.stringify(active);
    writeUrl((p) => writeFiltersToSearchParams(p, active));
  };

  // Columns shown and their order (per user, this browser), column templates (auth service) and
  // filter templates (user preferences), each under the "invoicing" scope.
  const { user, token } = useAuth();
  const columnPrefs = useColumnPrefs(user?.id, INVOICING_COLUMN_VIEW);
  const columnTemplates = useColumnTemplates(user?.id, token, INVOICING_SCOPE);
  const filterTemplates = useFilterTemplates(INVOICING_SCOPE);
  const visibleColumns = useMemo(() => normalizeQueueColumns(columnPrefs.visible), [columnPrefs.visible]);
  // Nothing is saved before the user is known: the layout is stored per user.
  const columnsReady = !!user?.id;

  const handleColumnsChange = (keys: string[]) => {
    if (!columnsReady) return;
    columnPrefs.save(normalizeQueueColumns(keys));
  };

  // Normalized, so a template shows as chosen when it equals the columns shown.
  const knownColumnTemplates = columnTemplates.templates.map((t) => ({ ...t, columns: normalizeQueueColumns(t.columns) }));
  const handleSaveColumnTemplate = async (name: string) => {
    // The server tells names apart by case: an existing one keeps its spelling, so no near-duplicate is added.
    const existing = columnTemplates.templates.find((t) => t.name.toLowerCase() === name.toLowerCase());
    const saved = await columnTemplates.createTemplate(existing?.name ?? name, visibleColumns);
    if (!saved) throw new Error("Not signed in");
  };

  // A saved filter on a column the queue no longer has is dropped, not left to empty the list.
  const knownFilterTemplates = useMemo(
    () => filterTemplates.templates.map((t) => ({ ...t, filters: t.filters.filter((f) => isQueueColumn(f.key)) })),
    [filterTemplates.templates],
  );
  const handleSaveFilterTemplate = async (name: string, filters: StoredFilter[]) => {
    await filterTemplates.saveTemplate(name, filters);
  };

  // Reordering the columns: the pencil turns it on, and the column headers can then be dragged.
  const [reordering, setReordering] = useState(false);
  // A drag starts after a few pixels, so a plain click on a header still sorts.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = visibleColumns.indexOf(String(active.id));
    const to = visibleColumns.indexOf(String(over.id));
    // Internal Reference stays first: nothing moves before it.
    if (from === -1 || to <= 0) return;
    handleColumnsChange(arrayMove(visibleColumns, from, to));
  };

  const jobHref = (id: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("shipment", id);
    return `${pathname}?${p.toString()}`;
  };

  // Missing selling lines are flagged only where the job waits to be invoiced (To bill).
  const flagMissingLines = view === "to_bill";
  // The server search decides which rows are loaded; the selects and the column filters narrow those here.
  // Stale rows are not shown after an error.
  const shown = useMemo(
    () => (isError ? [] : filterQueueRows(rows, { columnFilters: activeFilters, flagMissingLines })),
    [rows, isError, activeFilters, flagMissingLines],
  );
  const info = useMemo(() => queueRowInfo(shown), [shown]);

  const hasListFilters = activeFilters.length > 0;
  const viewCount = counts?.[VIEW_COUNT[view]];

  const clearFilters = () => {
    setShownFilters([]);
    writtenFilters.current = "[]";
    writeUrl((p) => {
      // an old link may still carry the removed direction, status and customer filters
      p.delete("dir");
      p.delete("status");
      p.delete("customer");
      writeFiltersToSearchParams(p, []);
    });
  };

  const columns = arrangeQueueColumns(queueColumns({
      info,
      jobHref,
      onDocs: (r) => setDocsJob({ id: r.shipmentId, jobNumber: r.jobNumber }),
      onChat: (r) => setChatJob({ id: r.shipmentId, jobNumber: r.jobNumber }),
      unreadBy,
      flagMissingLines,
    }), visibleColumns, reordering);

  let emptyText =
    view === "invoiced"
      ? "No invoiced jobs yet."
      : view === "invoiced_charges_open"
        ? "Every job marked Invoiced has all its charges on an invoice, and owes no credit."
      : view === "unbilled_arrivals"
        ? "No unbilled jobs past their tax date — a job appears here on its tax date (it arrived, departed or was delivered) and operations hasn't set its Shipment Status to Billing yet."
      : view === "all"
        ? "No shipments here — a job appears once operations set its Shipment Status to Billing, once it is invoiced, or once a charge waits on a job whose invoice was issued or credited. Cancelled jobs are left out, unless a charge added after their invoice waits."
        : "No jobs to bill — a job appears here once operations set its Shipment Status to Billing, or once a charge waits on a job whose invoice was issued or credited.";
  if (debounced || hasListFilters) emptyText = "No shipments match these filters.";
  if (isFetching) emptyText = "Loading the queue…";
  if (isError) emptyText = "Could not load the invoicing queue.";

  return (
    <div className="bg-slate-50 min-h-full px-8 py-6">
      <div className="max-w-[1400px] mx-auto flex flex-col gap-5">
        {/* Back to the Finance tiles, just above the bar. */}
        <SectionBackLink className="-mb-3 self-start" />
        {/* One bar: the title, the stage tabs with their counts, then search, the table tools and the action. */}
        <div className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${CARD} px-4 py-3`}>
          <h1 className={PAGE_TITLE}>Invoicing</h1>
          <div role="tablist" aria-label="Invoicing stage" className="flex items-center gap-1 self-stretch min-w-0 max-w-full overflow-x-auto overflow-y-hidden">
            {STAGE_TABS.map((t) => {
              const active = view === t.key;
              const n = counts?.[VIEW_COUNT[t.key]];
              return (
                <Fragment key={t.key}>
                  {t.dividerBefore && <span aria-hidden className="w-px h-5 bg-slate-200 mx-2" />}
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    title={t.title}
                    onClick={() => setView(t.key)}
                    // the colours of the app's tab strip (RecordTabs), with a count on each tab
                    className={`flex items-center gap-2 h-full px-2 -mb-px bg-transparent border-0 border-b-2 cursor-pointer text-[13px] whitespace-nowrap transition-colors ${
                      active
                        ? "border-indigo-600 text-indigo-600 font-semibold"
                        : "border-transparent text-slate-500 font-medium hover:text-slate-900"
                    }`}
                  >
                    {t.label}
                    {n !== undefined && (
                      <span
                        className={`rounded-full px-2 text-[11px] font-semibold leading-5 tabular-nums ${
                          active ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {n}
                      </span>
                    )}
                  </button>
                </Fragment>
              );
            })}
          </div>
          {/* It wraps on narrow screens, kept to the right. */}
          <div className="flex flex-wrap items-center justify-end gap-3 ml-auto">
            {/* antd gives the input width: 100% outside Tailwind's layers, hence the important flag */}
            <Input
              placeholder="Search..."
              aria-label="Search shipments"
              prefix={<SearchOutlined className="text-slate-400" />}
              maxLength={SEARCH_MAX}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                lastWritten.current = e.target.value;
                setParams({ q: e.target.value });
              }}
              allowClear
              className="!w-48"
            />
            {/* A square button, not a text link, so the bar keeps its width when a filter is set. */}
            {hasListFilters && (
              <Tooltip title="Clear filters">
                <button
                  type="button"
                  aria-label="Clear filters"
                  onClick={clearFilters}
                  className={`${TOOLBAR_BUTTON_CLASS} cursor-pointer`}
                >
                  <ClearOutlined />
                </button>
              </Tooltip>
            )}
            <ColumnFiltersPopover
              filters={shownFilters}
              onChange={handleFiltersChange}
              columns={QUEUE_COLUMN_META}
              templates={knownFilterTemplates}
              onSaveTemplate={handleSaveFilterTemplate}
              onDeleteTemplate={filterTemplates.deleteTemplate}
              isSaving={filterTemplates.isSaving}
              defaultColumn={FIRST_QUEUE_COLUMN}
            />
            <ColumnPickerPopover
              columns={QUEUE_COLUMN_META}
              fixedKeys={FIXED_QUEUE_COLUMNS}
              allKeys={QUEUE_DEFAULT_COLUMNS}
              visible={visibleColumns}
              onChange={handleColumnsChange}
              templates={knownColumnTemplates}
              onSaveTemplate={handleSaveColumnTemplate}
              onDeleteTemplate={columnTemplates.deleteTemplate}
              ready={columnsReady}
            />
            <Tooltip title={reordering ? "Done reordering" : "Reorder columns"}>
              <button
                type="button"
                aria-label="Reorder columns"
                aria-pressed={reordering}
                disabled={!columnsReady}
                onClick={() => setReordering((on) => !on)}
                className={
                  reordering
                    ? "flex items-center justify-center shrink-0 rounded-lg border w-8 h-8 p-0 transition-colors cursor-pointer border-indigo-500 bg-indigo-50 text-indigo-600"
                    : `${TOOLBAR_BUTTON_CLASS} cursor-pointer disabled:cursor-not-allowed disabled:opacity-50`
                }
              >
                <EditOutlined />
              </button>
            </Tooltip>
            <button type="button" onClick={() => setCreateOpen(true)} className={btnPrimary}>
              <PlusOutlined />
              Create invoice
            </button>
          </div>
        </div>

        {reordering && (
          <div className="-mt-2 rounded-lg bg-indigo-50 px-4 py-2 text-[13px] text-indigo-700">
            Drag the column headers to change their order. Internal Reference stays first. Click the pencil again when
            you are done.
          </div>
        )}

        {isError && (
          <Alert
            type="error"
            showIcon
            message="Could not load the invoicing queue."
            action={
              <Button size="small" onClick={refetch} loading={isFetching}>
                Retry
              </Button>
            }
          />
        )}
        {/* Mock council S5-2: without this the late-charge jobs dropped from To bill and All without a word. */}
        {!isError && lateChargesNotRead && (
          <Alert
            type="warning"
            showIcon
            message="Jobs with a charge added after their invoice could not be read: they are missing from To bill and All, and from the counts. Try again in a moment."
          />
        )}
        {!isError && notChecked > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`Only the newest invoiced jobs were checked: ${notChecked.toLocaleString("en-US")} older one${notChecked !== 1 ? "s were" : " was"} not. Use the search to check them.`}
          />
        )}
        {truncated && viewCount !== undefined && (
          // The selects narrow only the rows loaded here; only the server search reaches older jobs.
          <ListCapNotice
            shown={rows.length}
            total={viewCount}
            noun="shipments"
            hint="use the search to find older ones; the filters apply to the shipments shown"
          />
        )}

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={visibleColumns} strategy={horizontalListSortingStrategy}>
            <DataTable<QueueRow>
              resizeKey="invoicing:billing-queue"
              components={reordering ? { header: { cell: DraggableHeaderCell } } : undefined}
              // no rows yet or a failed request: the footer then states no count
              dataSource={hasData && !isError ? shown : undefined}
              columns={columns}
              rowKey="shipmentId"
              loading={isFetching}
              scroll={{ x: "max-content" }}
              // Back from a job finds the page, the rows per page and the sort as they were left.
              rememberKey={`invoicing:billing-queue:${view}`}
              resetKey={`${view}|${debounced}|${JSON.stringify(activeFilters)}`}
              locale={{ emptyText }}
              rowClassName={(r) => (info.get(r.shipmentId)?.rowStyle?.color ? "cf-row-fg" : "")}
              onRow={(r) => {
                const fg = info.get(r.shipmentId)?.rowStyle?.color;
                return {
                  onClick: () => onOpen(r.shipmentId),
                  className: "cursor-pointer",
                  ...(fg ? { style: { "--cf-row-fg": fg } as React.CSSProperties } : {}),
                };
              }}
            />
          </SortableContext>
        </DndContext>

        <Drawer
          open={!!docsJob}
          onClose={() => setDocsJob(null)}
          width={480}
          destroyOnHidden
          classNames={{ body: "!p-0" }}
          title={docsJob ? `Documents — ${docsJob.jobNumber}` : "Documents"}
        >
          {docsJob && <DocumentsPanel shipmentId={docsJob.id} />}
        </Drawer>
        {/* Chat — the shipment's internal conversation; opening it marks it read. */}
        <Drawer
          open={!!chatJob}
          onClose={() => setChatJob(null)}
          width={460}
          destroyOnHidden
          classNames={{ body: "!p-0" }}
          title={chatJob ? `Chat — ${chatJob.jobNumber}` : "Chat"}
        >
          {chatJob && <ChatPanel shipmentId={chatJob.id} />}
        </Drawer>
        <CreateInvoiceModal open={createOpen} onClose={() => setCreateOpen(false)} onSelect={onOpen} />
      </div>
    </div>
  );
}

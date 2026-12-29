"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DraggableHeaderCell } from "@/components/DraggableHeaderCell";
import { partyUpdate } from "@/app/shipments/_lib/parties";
import { linkHeldTo } from "@/lib/partyLinks";
import { saveProblem } from "@/lib/changedMeanwhile";
import { invoiceCellMode } from "@/app/shipments/_lib/commercialInvoices";
import { useQuery } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import { Input, Select, Drawer, Tooltip, Popover, Pagination, Badge, AutoComplete, Modal, Button, Checkbox, type InputRef } from "antd";
import { Table } from "@/components/Table";
import { SearchOutlined, PlusOutlined, FileTextOutlined, FilterOutlined, CloseOutlined, DownloadOutlined, MessageOutlined, WarningFilled } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
} from "@dnd-kit/sortable";
import { getFieldValue, buildRowData, useShipmentMutations, type ShipmentItem } from "@/hooks/useShipments";
import { useReadShipment, useShipment } from "@/hooks/useShipment";
import { ListCapNotice } from "@/components/ListCapNotice";
import Link from "next/link";
import { canChangeShipmentDetails, canChangeShipmentField, isApprovedByLocked, isCreditCheckLocked, SALES_REFERENCE_LOCKED_HINT, salesReferenceLocked, WAREHOUSE_DATE_FIELDS, WAREHOUSE_DATES_BY_WAREHOUSE } from "@/lib/shipmentEditRule";
import { LeaveT1Modal } from "./LeaveT1Modal";
import { CUSTOMS_PROCEDURE_LOCKED_HINT, customsProcedureLocked, dropsCustomsOffice } from "@/lib/customsOffices";
import { COLUMNS, COLUMN_MAP, getCellConditionalStyle, getFilteredStatusOptions, getRowConditionalStyle, getShipmentUrgency, gridFilterOptions, isFixedColumn, shownDate, withFixedColumns, type CellStyle } from "@/lib/columnConfig";
import { useAuth, useCanChangeCustomsOffice } from "@/lib/auth/AuthContext";
import { useColumnView } from "@/hooks/useColumnView";
import { DEFAULT_SHIPMENT_COLUMNS, SHIPMENT_DEFAULTS_VERSION } from "@/hooks/useColumnPrefs";
import { NewDefaultColumnsNotice } from "@/components/NewDefaultColumnsNotice";
import { MY_JOBS_PARAM, asksMyJobs, withMyJobs } from "@/app/shipments/_lib/myJobs";
import { resizableColumns, useColumnWidths } from "@/hooks/useColumnWidths";
import { FadeText } from "@/components/FadeText";
import { CELL_PADDING_CLASS, PINNED_ICON_WIDTHS, TICK_BOX_WIDTH, UNPINNED_ICON_WIDTH, shipmentsTableWidth } from "@/app/shipments/_lib/listLayout";
import { useFilterTemplates } from "@/hooks/useFilterTemplates";
import { useMessages, useToast } from "@/lib/toast";
import { RECEIVED_TICKS, isReceivedTick, receivedFollowsDocuments, receivedValue, toggledReceivedOverride } from "@/lib/customsReceived";
import { ColumnPicker } from "./ColumnPicker";
import { OverviewTiles, type TileId } from "./OverviewTiles";
import { NeedsAttentionTable } from "./NeedsAttentionTable";
import { DocumentsPanel } from "./DocumentsPanel";
import { dimensionLineIsEmpty } from "@/lib/cargo";
import { MasterJobHoverCard } from "@/components/MasterJobHoverCard";
import { ShipmentHoverCard } from "@/components/ShipmentHoverCard";
import { CommercialInvoicesModal } from "./CommercialInvoicesModal";
import { ShipmentChatDrawer } from "./ChatPanel";
import { ApprovedByLockedContext, CancelOfferedContext, CreditCheckLockedContext, EditableCell, FreightModeContext, ShipmentDetailsEditableContext } from "@/app/shipments/[jobNumber]/_components/EditableCell";
import { shipmentEmailSubject } from "@/app/shipments/_lib/shipmentEmail";
import { typedSearchParams } from "@/app/shipments/_lib/allFieldsSearch";
import { addressFiltersKey } from "@/app/shipments/_lib/addressFilters";
import { keepsToItsAddress, listAddresses, rememberedAfter, type RememberedFilters } from "@/app/shipments/_lib/rememberedFilters";
import { rowHref } from "@/app/shipments/_lib/rowHref";
import { cellText, csvFileName, csvRows, isDateColumn, passesFilter } from "@/app/shipments/_lib/listCells";
import { forgetPlace, keepPlace, opensHere, pageFor, placeIn, type ListPlace } from "@/lib/listPlace";
import { writeFiltersToSearchParams } from "@/lib/filterSearchParams";
import { replaceQuery } from "@/lib/urlParams";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { CustomerCell } from "./CustomerCell";
import { PersonCell } from "./PersonCell";
import { EmptyHandledByDialog } from "@/components/EmptyHandledByDialog";
import { emptiesHandledBy } from "@/lib/handledBy";
import { usePeopleNames } from "@/hooks/usePeopleNames";
import { useShipmentListMoney } from "@/hooks/useShipmentListMoney";
import { LoadFailed } from "@/components/LoadFailed";
import { isMoneyColumn, moneyText, NOT_SHOWN_WHY } from "@/app/shipments/_lib/listMoney";
import { CancelReasonDialog } from "./CancelReasonDialog";
import { asksCancelReason, cancelOffered, cancelUpdate } from "./cancelReason";
import { asksBillingRelease } from "./billingRelease";
import { BillingReleaseDialog } from "./BillingReleaseDialog";
import { GreenCreditCheck } from "@/components/finance/GreenCreditConfirm";
import { checksCreditOnGreen } from "@/lib/paymentWarnings";
import { CANCELLED_STATUS, loadTypeLabel } from "@/lib/enums";
import { downloadCsv } from "@/lib/csv";
import { rowsToExport, selectedRows } from "./selectedRows";
import { businessToday } from "@/lib/date";
import { BTN, BTN_GHOST, BTN_PRIMARY, BTN_SM, BTN_WRAPS, CARD, EMPTY, HINT, ICON_BTN, ICON_BTN_GHOST, LINK, LINK_FOCUS, PAGE_TITLE } from "@/styles/ui";

// --- Props ---

export interface ShipmentsTableProps {
  shipments: ShipmentItem[];
  isLoading: boolean;
  /** The last request failed: an empty table then says so, not that nothing was found. */
  isError?: boolean;
  /** Left out, there is no New Shipment button. */
  onCreateClick?: () => void;
  /** Opens the Master Job dialog; the rows ticked in the table come pre-selected, also those a search has since taken off the list. Left out, there is no button. */
  onAddMasterJob?: (selectedShipmentIds: string[], selected: ShipmentItem[]) => void;
  /**
   * Set when the table is shown as a view of the shipments on another page (e.g. Warehouse):
   * the page gets this title instead of "Shipments", no overview tiles, and keeps its own
   * columns, filters and their templates under `key`, starting from `defaultColumns` (a
   * stable array). Only the rows are the shipments' own. `leadColumn` is always shown, as
   * the very first column, ahead of Internal Reference.
   * `detailHref` is where a reference leads instead of the shipment detail, ":id" standing
   * for the shipment's id. `readonlyColumns` (a stable array) are shown as plain text here
   * even though they can be edited in Shipments. `quickFilter` puts a filter by that
   * column's own options (kept in ?quick=) in the place of the shipment status one.
   * An empty `title` leaves the heading out, for a page that has its own (a Co-Loading service).
   */
  view?: { key: string; title: string; detailHref?: string; defaultColumns?: string[]; leadColumn?: string; readonlyColumns?: string[]; quickFilter?: { column: string; allLabel: string } };
  /**
   * Buttons in place of New Shipment, each acting on the ticked rows; the selection is
   * cleared after. Primary (with a plus) unless `secondary`, which is for stepping back.
   */
  selectionActions?: { label: string; secondary?: boolean; onClick: (selectedShipmentIds: string[]) => void }[];
  /** Shown at the left end of the toolbar, before any buttons (e.g. a count the page keeps). */
  toolbarLead?: React.ReactNode;
  /**
   * How many shipments the page loaded (`shown`, the newest) of all its search finds (`total`):
   * when that is not all of them, the list says so.
   */
  cap?: { shown: number; total: number };
  /** Told the columns shown (their keys, in order) whenever they change: the search looks only in them. */
  onVisibleColumnsChange?: (columnKeys: string[]) => void;
  /** Shown over the table, with the list's cap (e.g. that the search looks in every field). */
  notice?: React.ReactNode;
}

type ColFilter = { key: string; value: string };

// The column filters an address holds, as ?f.<colKey>=<value>.
const columnFiltersOf = (params: Pick<URLSearchParams, "forEach">): ColFilter[] => {
  const out: ColFilter[] = [];
  params.forEach((value, key) => {
    if (key.startsWith("f.")) out.push({ key: key.slice(2), value });
  });
  return out;
};

// Columns holding a party name, each paired with the CRM customer id it links to.
const PARTY_ID_FIELD = {
  customer: "customerId",
  shipper: "shipperId",
  consignee: "consigneeId",
  agent: "agentId",
} as const;
type PartyColumn = keyof typeof PARTY_ID_FIELD;
const isPartyColumn = (key: string): key is PartyColumn => key in PARTY_ID_FIELD;

const STATUS_OPTIONS = [
  { value: "all", label: "All Statuses" },
  { value: "active", label: "Active" },
  { value: "in-transit", label: "In Transit" },
  { value: "customs", label: "Customs" },
  { value: "delivered", label: "Delivered" },
];

const PAGE_SIZE_OPTIONS = [50, 100, 150, 200];

// Cells that open the shipment's Container Details tab.
const CONTAINER_LINK_COLUMNS = new Set(["containerNumber", "containerTypeSummary", "totalTeu"]);

// The value a cell is coloured by: what it shows. Invoice Value shows the commercial invoices' totals per
// currency (civByCurrency) once there are any, and the single typed field is then empty: coloured by that,
// a filled cell came out red (QA SHP-0085).
function colourValue(shipment: ShipmentItem, key: string): string {
  if (key === "commercialInvoiceValue" && shipment.civByCurrency) return shipment.civByCurrency;
  return getFieldValue(shipment, key);
}

const MAX_RECENT_SEARCHES = 5;

// The default columns as a saved set is drawn (Internal Reference first), to tell a set of one's own from them.
const DEFAULT_COLUMNS_DRAWN = withFixedColumns(DEFAULT_SHIPMENT_COLUMNS);

// What the Internal Reference's colour says, for the legend: its department's, as the conditional
// formatting gives it (columnConfig getCellConditionalStyle). It stays on a red (OBL waiting) row,
// so the legend is true there too (mock council S9-3).
const DEPARTMENT_COLOURS = (COLUMN_MAP.get("department")?.options ?? []).flatMap((department) => {
  const color = getCellConditionalStyle("jobNumber", "", { department })?.color;
  return color ? [{ label: department.replace(/\s+Department$/i, ""), color }] : [];
});

// The warning triangle's colours: the class, and the same colour for a row whose text is forced red.
const TRIANGLE_TONES = {
  critical: { className: "text-red-500", color: "var(--color-red-500)" },
  warning: { className: "text-amber-500", color: "var(--color-amber-500)" },
  none: { className: "text-slate-400", color: "var(--color-slate-400)" },
} as const;

// A cell that leads somewhere is a link (LINK) - unless a conditional-format rule colours it: then
// its own colour (an inline style) shows, which LINK's "!" colour would beat.
const cellLinkClass = (color: string | undefined) => (color ? `hover:!underline ${LINK_FOCUS}` : LINK);

export const ShipmentsTable = ({
  shipments,
  isLoading,
  isError = false,
  onCreateClick,
  onAddMasterJob,
  view,
  selectionActions,
  toolbarLead,
  cap,
  onVisibleColumnsChange,
  notice,
}: ShipmentsTableProps) => {
  const appRouter = useRouter();
  // What the list's own controls make of its address is noted as theirs: it is no new arrival (the
  // remembered filters, below).
  const router = useMemo(
    () => ({
      ...appRouter,
      replace: (href: string, options?: Parameters<typeof appRouter.replace>[1]) => {
        listAddresses.wrote(href);
        appRouter.replace(href, options);
      },
    }),
    [appRouter],
  );
  const pathname = usePathname();
  // A control's change of the address, made without a navigation: with the network off that one fails and
  // the browser's own error page takes the list's place (CU30 N33).
  const writeAddress = (params: URLSearchParams) => {
    const qs = params.toString();
    listAddresses.wrote(qs ? `${pathname}?${qs}` : pathname);
    replaceQuery(pathname, params);
  };
  const searchParams = useSearchParams();
  const { user, token } = useAuth();
  const canChangeOffice = useCanChangeCustomsOffice();
  const { updateField, updateShipment } = useShipmentMutations();
  // The columns' own failures (a party refused) are said with this one: it stays the same between renders.
  const message = useMessages();
  const viewKey = view?.key;
  const viewDefaults = view?.defaultColumns;
  const columnScope = useMemo(
    () => (viewKey ? { scope: viewKey, defaults: viewDefaults ?? DEFAULT_SHIPMENT_COLUMNS } : undefined),
    [viewKey, viewDefaults],
  );
  const { visible: chosen, setVisible, resetColumns, ownColumns, templates, activeTemplateId, isDirty, applyTemplate, deactivate, saveAsTemplate, deleteTemplate } =
    useColumnView(user?.id, token, columnScope);
  // Column widths the user dragged, kept per user in this browser; a view on another page
  // (Customs, Warehouse) keeps its own.
  const { widthOf, resizeProps, resetAll: resetWidths, hasWidths } = useColumnWidths(user?.id, viewKey ?? "shipment");
  // The view's lead column goes in front of whatever the user chose and cannot be dropped.
  const leadColumn = view?.leadColumn;
  const viewReadonly = view?.readonlyColumns;
  const visible = useMemo(() => (leadColumn ? [leadColumn, ...chosen.filter((k) => k !== leadColumn)] : chosen), [chosen, leadColumn]);
  // Reported by content, not by array identity: with a template active the column list is a new
  // array on every render, and the parent storing it would re-render this table forever.
  const visibleKey = visible.join("\n");
  useEffect(() => onVisibleColumnsChange?.(visibleKey ? visibleKey.split("\n") : []), [visibleKey, onVisibleColumnsChange]);
  // Search text, kept in sync with the URL ?q= param (also driven by the global top-nav search)
  const urlQuery = searchParams.get("q") ?? "";
  const [search, setSearch] = useState(urlQuery);
  useEffect(() => {
    setSearch(urlQuery);
  }, [urlQuery]);

  const onSearchChange = (value: string) => {
    setSearch(value);
    writeAddress(typedSearchParams(searchParams, value));
  };

  // The last few searches, offered when the search box is clicked into. A search counts
  // once it is finished: Enter, leaving the box, or leaving the page.
  const recentKey = `shipments:recent-searches:${user?.id ?? "anon"}`;
  const [recentSearches, setRecentSearches] = useState<string[]>([]);
  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
      setRecentSearches(Array.isArray(stored) ? stored.filter((v) => typeof v === "string").slice(0, MAX_RECENT_SEARCHES) : []);
    } catch {
      setRecentSearches([]);
    }
  }, [recentKey]);
  const rememberSearch = (value: string) => {
    const text = value.trim();
    if (!text) return;
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
      const prev = Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : [];
      const next = [text, ...prev.filter((v) => v.toLowerCase() !== text.toLowerCase())].slice(0, MAX_RECENT_SEARCHES);
      localStorage.setItem(recentKey, JSON.stringify(next));
      setRecentSearches(next);
    } catch {
      // Storage unavailable — there is just no history to offer.
    }
  };
  const rememberRef = useRef({ rememberSearch, search });
  rememberRef.current = { rememberSearch, search };
  useEffect(() => () => rememberRef.current.rememberSearch(rememberRef.current.search), []);
  const recentOptions = recentSearches
    .filter((v) => v.toLowerCase() !== search.trim().toLowerCase() && v.toLowerCase().includes(search.trim().toLowerCase()))
    .map((v) => ({ value: v }));

  // Status bucket is URL-backed (?status=) like the search, so ShipmentsView can read it
  // and push it to the server-side query.
  const statusFilter = searchParams.get("status") ?? "all";
  const setStatusFilter = (value: string) => {
    persist({ status: value });
    const params = new URLSearchParams(searchParams.toString());
    if (value && value !== "all") params.set("status", value);
    else params.delete("status");
    writeAddress(params);
  };

  // Overview tile is URL-backed (?tile=) like search/status, and narrows the same
  // server-side query — so a tile combines with search and column filters.
  const activeTile = (searchParams.get("tile") as TileId | null) ?? null;
  const setActiveTile = (value: TileId | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set("tile", value);
    else params.delete("tile");
    writeAddress(params);
  };

  // "My jobs" (?mine=1, _lib/myJobs): the Shipments list narrowed to the jobs the signed-in user
  // handles or covers, by the server over every job (ShipmentsView sends it), and remembered with
  // the Status. Only on the list itself, not on a view of another page (mock council S9-1).
  const myJobs = !viewKey && asksMyJobs(searchParams);
  const setMyJobs = (on: boolean) => {
    persist({ mine: on });
    writeAddress(withMyJobs(searchParams, on));
  };

  // The view's quick filter (?quick=), applied here over the rows the page was given.
  const quickColumn = view?.quickFilter?.column;
  const quick = searchParams.get("quick") ?? "all";
  const setQuick = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value && value !== "all") params.set("quick", value);
    else params.delete("quick");
    writeAddress(params);
  };

  // Back from a shipment opened in this list: on the page it was left on, with the same rows ticked.
  const placeKey = `${pathname}:${user?.id ?? "anon"}`;
  const [leftAt] = useState(() => placeIn(placeKey));
  useEffect(() => forgetPlace(placeKey), [placeKey]);
  const [pageSize, setPageSize] = useState(leftAt?.pageSize ?? 50);
  const [chosenPage, setChosenPage] = useState({ page: leftAt?.page ?? 1, signature: leftAt?.signature ?? "" });
  const [docsShipment, setDocsShipment] = useState<ShipmentItem | null>(null);
  // Shipment whose Commercial Invoices dialog is open, as it was clicked. The dialog gets its fresh row
  // while the list has one, else this one: after a save that failed, the list read again may not have
  // the job any more (deleted meanwhile), and the dialog closed with the rows typed (SH30-3133).
  const [invoicesShipment, setInvoicesShipment] = useState<ShipmentItem | null>(null);
  const [chatShipment, setChatShipment] = useState<Pick<ShipmentItem, "id" | "jobNumber"> | null>(null);
  // A Handled By about to be emptied: asked first.
  const [emptying, setEmptying] = useState<{ shipment: ShipmentItem; saw: string } | null>(null);
  // A row whose status is being set to Cancelled Shipment: the reason is asked first (D22).
  const [cancelling, setCancelling] = useState<{ shipment: ShipmentItem; saw?: string } | null>(null);
  // A T1 job being given another procedure: the loss of its Customs Office is asked about first (CU30 #24).
  const [leavingT1, setLeavingT1] = useState<{ shipment: ShipmentItem; value: string; saw?: string } | null>(null);
  // A job being set to Billing, and the Billing status picked: what it still lacks is shown first (O11 / Q9 b).
  const [releasing, setReleasing] = useState<{ shipment: ShipmentItem; status: string; saw?: string } | null>(null);
  // Credit Checks being set to Green: asked first when the customer has a credit warning, as on the shipment. One after
  // the other: Green chosen on a second job while the first one's credit is read waits its turn.
  const [greens, setGreens] = useState<{ shipment: ShipmentItem; value: string; saw?: string }[]>([]);
  const greening = greens[0];
  const greenAnswered = (id: string) => setGreens((waiting) => waiting.filter((g) => g.shipment.id !== id));
  // ?chat=<shipmentId> (from a mention notification) opens that shipment's chat, then
  // drops out of the URL so the drawer can be closed and the same link used again. A job that is not
  // among the loaded rows is read on its own; one that can't be read (another company's, a deleted
  // one) is said to be so, instead of an empty chat (SH30-0349).
  const chatParam = searchParams.get("chat");
  const { shipment: chatTarget, isLoading: chatTargetLoading, error: chatTargetError } = useShipment(chatParam ?? undefined, { shipments, isLoading });
  // The link answered already: it stays in the URL for a moment after.
  const chatAnswered = useRef<string | null>(null);
  useEffect(() => {
    if (!chatParam) chatAnswered.current = null;
    if (!chatParam || isLoading || chatTargetLoading) return;
    if (chatAnswered.current !== chatParam) {
      chatAnswered.current = chatParam;
      if (chatTarget) setChatShipment(chatTarget);
      else message.error(chatTargetError ?? "Shipment not found.");
    }
    const params = new URLSearchParams(searchParams.toString());
    params.delete("chat");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [chatParam, isLoading, chatTarget, chatTargetLoading, chatTargetError, message, searchParams, router, pathname]);
  // Unread chat messages per shipment, for the red badge on the chat icon.
  const { data: unreadData } = useQuery({
    queryKey: ["shipment-comments", "unread"],
    queryFn: () => api.shipments.commentUnread(),
    refetchInterval: 30000,
  });
  const unreadBy = useMemo(() => new Map((unreadData?.unread ?? []).map((u) => [u.shipmentId, u.unread])), [unreadData]);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>(leftAt?.selected ?? []);
  // The ticked shipments as last seen, so a tick kept across searches still goes to the Master Job dialog (SHP-0138).
  const selectedSeen = useRef(leftAt?.seen ?? new Map<string, ShipmentItem>());
  const handleSelectionChange = (keys: React.Key[], rows: ShipmentItem[]) => {
    for (const row of rows) if (row) selectedSeen.current.set(row.id, row);
    setSelectedKeys(keys);
  };

  // Per-column filters, persisted in the URL as ?f.<colKey>=<value>
  const [filters, setFilters] = useState<ColFilter[]>(() => columnFiltersOf(searchParams));

  // The URL holds the current filters so a view can be shared or reloaded, but
  // leaving for another section and coming back lands on a bare /shipments.
  // Remember the last set per user and restore it on arrival, so filtering
  // survives navigation until it is cleared or changed by hand.
  // The search text is deliberately not remembered: it only applies while it is
  // being typed, and leaving the page clears it.
  const detailHref = view?.detailHref ?? "/shipments/:id";
  // A view that opens a shipment on its own page (Customs' ?open=) keeps the list's search and filters
  // in the address, for the way back.
  const listQuery = detailHref.split("?")[0] === pathname.replace(/\/$/, "") ? searchParams.toString() : "";
  const storageKey = `${view?.key ?? "shipments"}:list-filters:${user?.id ?? "anon"}`;
  // Read from the address the page was entered by, not from what is done on it: "Show all" from the
  // main search, or a link that names a tile or a filter of its own (a tile of Shipments → Managers),
  // opens exactly what it names (_lib/rememberedFilters keepsToItsAddress).
  const [enteredByLink, setEnteredByLink] = useState(() => keepsToItsAddress(searchParams, !!viewKey));
  const persist = (next: RememberedFilters) => {
    // Entered by such a link, the filters on screen are the link's: they are not remembered, and
    // what was remembered before stays for the next plain arrival.
    const entry = rememberedAfter({ status: statusFilter, filters, mine: myJobs }, next, enteredByLink);
    if (!entry) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(entry));
    } catch {
      // Storage unavailable (private mode / quota) — filters just won't survive navigation.
    }
  };

  // The address the list was last seen at; none before it is entered.
  const seenQuery = useRef<string | null>(null);
  useEffect(() => {
    const query = searchParams.toString();
    if (seenQuery.current === query) return;
    const entering = seenQuery.current === null;
    seenQuery.current = query;
    const byHand = listAddresses.ledTo(query);
    const byLink = keepsToItsAddress(searchParams, !!viewKey);
    if (!entering) {
      // The menu's Shipments clicked on the open list, Back or a link leaves the page where it is, and
      // is an arrival all the same, like one from another page (SH30-0159): else the Status went back to
      // All with the column filters still on.
      if (byHand) return;
      setEnteredByLink(byLink);
      setFilters(columnFiltersOf(searchParams));
    }
    // Entered by a link that keeps to its address, the list opens the rows it counted, not fewer.
    // Nothing is cleared - what is remembered stays so for the next plain arrival, and nothing done
    // on this page writes over it (persist) - and this runs on arrival only, never on a tile
    // clicked on the page.
    if (byLink) return;
    let stored: RememberedFilters | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    } catch {
      stored = null;
    }
    if (!stored) return;

    // Anything the incoming URL specifies wins (e.g. a search from the top nav);
    // only the parts it leaves out are restored.
    const params = new URLSearchParams(searchParams.toString());
    let changed = false;
    if (!params.get("status") && stored.status && stored.status !== "all") {
      params.set("status", stored.status);
      changed = true;
    }
    // "My jobs" only on the Shipments list itself: the views have no such button.
    if (!viewKey && stored.mine && !asksMyJobs(params)) {
      params.set(MY_JOBS_PARAM, "1");
      changed = true;
    }
    const urlHasColumnFilters = Array.from(params.keys()).some((k) => k.startsWith("f."));
    const storedFilters = (stored.filters ?? []).filter((f) => f.key);
    if (!urlHasColumnFilters && storedFilters.length > 0) {
      writeFiltersToSearchParams(params, storedFilters);
      setFilters(storedFilters);
      changed = true;
    }
    if (changed) {
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
    // Restoring is what happens when the page is entered: any other change of the address ends above.
  }, [searchParams, storageKey, router, pathname, viewKey]);

  const applyFilters = (next: ColFilter[]) => {
    setFilters(next);
    persist({ filters: next });
    const params = new URLSearchParams(searchParams.toString());
    // One parameter per filter, so two on the same column both survive a reload.
    writeAddress(writeFiltersToSearchParams(params, next.filter((f) => f.key)));
  };

  // With no filters the panel still opens on one empty row (column + value), ready to fill in; it
  // becomes a filter once edited, as everywhere in the app (ColumnFilterRows).
  const shownFilters: ColFilter[] = filters.length > 0 ? filters : [{ key: "", value: "" }];
  const addFilter = () => applyFilters([...shownFilters, { key: "", value: "" }]);
  const updateFilter = (i: number, patch: Partial<ColFilter>) =>
    applyFilters(shownFilters.map((f, idx) => (idx === i ? { ...f, ...patch } : f)));
  const removeFilter = (i: number) => applyFilters(shownFilters.filter((_, idx) => idx !== i));

  const activeFilters = useMemo(() => filters.filter((f) => f.key && f.value.trim()), [filters]);

  // Filter templates: named sets of column filters to switch between.
  const toast = useToast();
  const { templates: filterTemplates, saveTemplate: saveFilterTemplate, deleteTemplate: deleteFilterTemplate, isSaving: filterTemplateSaving } =
    useFilterTemplates(viewKey);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [templateNameOpen, setTemplateNameOpen] = useState(false);
  const templateNameFocus = useFocusOnOpen<InputRef>();
  const [templateName, setTemplateName] = useState("");
  // Template waiting for the user to confirm its deletion.
  const [filterTemplateToDelete, setFilterTemplateToDelete] = useState<{ id: string; name: string } | null>(null);
  // The template whose filters are exactly the ones applied now, if any.
  const filterSignature = (list: ColFilter[]) => JSON.stringify(list.filter((f) => f.key && f.value.trim()).map((f) => [f.key, f.value.trim()]));
  const activeFilterTemplate = filterTemplates.find((t) => t.filters.length > 0 && filterSignature(t.filters) === filterSignature(filters));
  const openTemplateName = () => {
    setTemplateName(activeFilterTemplate?.name ?? "");
    setTemplateNameOpen(true);
  };
  const submitTemplateName = async () => {
    const name = templateName.trim();
    if (!name || filterTemplateSaving) return;
    try {
      await saveFilterTemplate(name, activeFilters);
      toast.success(`Template "${name}" saved`);
      setTemplateNameOpen(false);
    } catch {
      toast.error("Could not save the template");
    }
  };

  const filterColumnOptions = useMemo(
    () => COLUMNS.filter((c) => c.type !== "popup").map((c) => ({ value: c.key, label: c.title })),
    [],
  );

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const oldIndex = visible.indexOf(String(active.id));
    const newIndex = visible.indexOf(String(over.id));
    if (oldIndex !== -1 && newIndex !== -1) {
      setVisible(arrayMove(visible, oldIndex, newIndex));
    }
  };

  // The company's users' names: Handled By and Holiday Cover are filtered and exported by them (S21-061).
  const peopleNames = usePeopleNames();
  // The money columns are the Costs Breakdown's, read in one batch for the list, only while one is shown or filtered on.
  const listedIds = useMemo(() => shipments.map((s) => s.id), [shipments]);
  const filtersMoney = activeFilters.some((f) => isMoneyColumn(f.key));
  const showsMoney = visible.some(isMoneyColumn);
  const { moneyOf, moneyFor, isLoading: moneyLoading, loadError: moneyError, reload: reloadMoney } = useShipmentListMoney(listedIds, showsMoney || filtersMoney);
  // Search and the status bucket are applied server-side (see ShipmentsView), so only the
  // per-column filters are refined here, over the rows the server returned.
  const filtered = useMemo(() => {
    // A blank cell counts as the column's first option (for Customs Priority that is
    // "Standard", the server default), so no row drops out of every quick-filter option.
    const quickDefault = quickColumn ? (COLUMN_MAP.get(quickColumn)?.options?.[0] ?? "") : "";
    const quickRows =
      quickColumn && quick !== "all"
        ? shipments.filter((s) => (getFieldValue(s, quickColumn) || quickDefault) === quick)
        : shipments;
    if (activeFilters.length === 0) return quickRows;
    return quickRows.filter((s) => activeFilters.every((f) => passesFilter(s, f, peopleNames, moneyOf)));
  }, [shipments, activeFilters, quickColumn, quick, peopleNames, moneyOf]);

  // Precompute per-row data + whole-row conditional tint once (used by every cell).
  const rowInfo = useMemo(() => {
    const m = new Map<string, { rowData: Record<string, string>; rowStyle: CellStyle | null }>();
    for (const s of filtered) {
      const rowData = buildRowData(s);
      m.set(s.id, { rowData, rowStyle: getRowConditionalStyle(rowData) });
    }
    return m;
  }, [filtered]);

  // Where the list is now, kept when a shipment is opened from it (a new tab leaves the list as it is).
  const placeNow = useRef<ListPlace | null>(null);
  const keepPlaceOnOpen = useCallback(
    (e: React.MouseEvent, shipmentId: string) => {
      if (placeNow.current && opensHere(e)) keepPlace(placeKey, placeNow.current, pathname, shipmentId);
    },
    [placeKey, pathname],
  );
  // On a phone nothing is pinned: the reference and the icons would take the whole width (CU30 N4).
  const narrow = useNarrowWindow();

  // Columns \u2014 driven by the user's selection, in the saved (draggable) order.
  const columns: ColumnsType<ShipmentItem> = useMemo(() => {
    const cols: ColumnsType<ShipmentItem> = visible
      .map((key) => COLUMN_MAP.get(key))
      .filter((col): col is NonNullable<typeof col> => !!col && col.type !== "popup")
      .map((col) => ({
      key: col.key,
      title: col.title,
      width: col.width,
      // The job number shows its own card on hover, so no native title tooltip under it.
      ellipsis: col.key === "jobNumber" ? { showTitle: false } : true,
      align: isReceivedTick(col.key) ? ("center" as const) : undefined,
      // Internal Reference + Master job stay frozen on the left while the rest scrolls.
      fixed: isFixedColumn(col.key) || col.key === leadColumn ? ("left" as const) : undefined,
      // A title wraps to two lines rather than being cut: the columns are held at their widths, some
      // narrower than their title in one line (mock test S21-058).
      onHeaderCell: () => ({ id: col.key, className: "!whitespace-normal" }) as React.HTMLAttributes<HTMLTableCellElement>,
      // Per-column conditional background tint (applies on every row).
      onCell: (record: ShipmentItem) => {
        const info = rowInfo.get(record.id);
        const cellBg = getCellConditionalStyle(col.key, colourValue(record, col.key), info?.rowData ?? {})?.backgroundColor;
        return cellBg ? { style: { backgroundImage: `linear-gradient(${cellBg}, ${cellBg})` } } : {};
      },
      render: (_: unknown, record: ShipmentItem) => {
        const info = rowInfo.get(record.id);
        const val = getFieldValue(record, col.key);
        // The Costs Breakdown's figures, as the shipment's Quote card has them; they are changed there.
        if (isMoneyColumn(col.key)) {
          const m = moneyOf(record.id);
          const text = moneyText(m, col.key);
          if (!text) {
            const why = m.state === "loading" ? "Loading the costs…" : m.state === "failed" ? "The costs could not be loaded" : "No costs entered on Costs Breakdown";
            return <span className={EMPTY} title={why}>{m.state === "loading" ? "…" : "\u2014"}</span>;
          }
          return (
            <FadeText className={m.state === "known" ? "text-slate-700 tabular-nums" : EMPTY} title={m.state === "hidden" ? NOT_SHOWN_WHY : undefined}>
              {text}
            </FadeText>
          );
        }
        const cellStyle = getCellConditionalStyle(col.key, colourValue(record, col.key), info?.rowData ?? {});
        const textStyle: React.CSSProperties | undefined = cellStyle
          ? { color: cellStyle.color, fontWeight: cellStyle.fontWeight }
          : undefined;

        // Internal Reference \u2192 opens the detail; resting the pointer on it shows a small
        // summary card (customer, mode and direction, cargo).
        if (col.key === "jobNumber") {
          return (
            <ShipmentHoverCard shipment={record} jobNumberColor={cellStyle?.color}>
              {/* A link, so it also opens in a new tab and with the keyboard. Not read ahead: a list has up to 200. */}
              <Link
                href={rowHref(detailHref, record.id, listQuery)}
                prefetch={false}
                onClick={(e) => keepPlaceOnOpen(e, record.id)}
                // cf-own-color: the department's colour is the legend's meaning, so a red (OBL waiting)
                // row doesn't turn it red (mock council S9-3), as the deadline triangle keeps its own (c2).
                className={`tabular-nums ${cellLinkClass(cellStyle?.color)} ${cellStyle?.fontWeight ? "" : "font-bold"} ${cellStyle?.color ? "cf-own-color" : ""}`}
                // Conditional formatting rules set these per row; without one the classes apply.
                style={{ color: cellStyle?.color, fontWeight: cellStyle?.fontWeight, ...(cellStyle?.color ? { "--cf-own-color": cellStyle.color } : {}) } as React.CSSProperties}
              >
                {record.jobNumber || "\u2014"}
              </Link>
            </ShipmentHoverCard>
          );
        }
        // Master job \u2192 opens it in the Master Jobs module; resting on it lists its shipments.
        if (col.key === "masterJob") {
          if (!val) return <span className={EMPTY}>{"\u2014"}</span>;
          if (!record.masterJobId) return <span style={textStyle}>{val}</span>;
          return (
            <MasterJobHoverCard masterJobId={record.masterJobId} mczNumber={val}>
              {/* A link, so it also opens in a new tab; the click stays off the row. */}
              <Link
                href={`/master-jobs?open=${record.masterJobId}`}
                onClick={(e) => e.stopPropagation()}
                className={`${cellLinkClass(textStyle?.color)} font-medium`}
                style={textStyle}
              >
                {val}
              </Link>
            </MasterJobHoverCard>
          );
        }
        // Sailing \u2192 opens the Co-Loading sailing the job is on.
        if (col.key === "sailing") {
          if (!val || !record.sailing) return <span className={EMPTY}>{"\u2014"}</span>;
          return (
            <Link
              href={`/co-loading/${record.sailing.serviceId}/sailings/${record.sailing.id}`}
              onClick={(e) => e.stopPropagation()}
              className={`${cellLinkClass(textStyle?.color)} font-medium`}
              style={textStyle}
            >
              {val}
            </Link>
          );
        }
        // Container Number / Type / Total TEU \u2192 open the shipment's Container Details tab.
        if (CONTAINER_LINK_COLUMNS.has(col.key)) {
          return val ? (
            <Link
              href={`/shipments/${record.id}?tab=container`}
              prefetch={false}
              onClick={(e) => keepPlaceOnOpen(e, record.id)}
              className={`${cellLinkClass(textStyle?.color)} font-medium`}
              style={textStyle}
            >
              {val}
            </Link>
          ) : (
            <span className={EMPTY}>{"\u2014"}</span>
          );
        }
        // Dimensions \u2192 open the shipment's Cargo Details tab, where its dimension lines are kept (owner's answer
        // 22 Nov), as Container Number opens Container Details. Bold once some are filled in.
        if (col.key === "dimensionsSummary") {
          return (
            <Link
              href={`/shipments/${record.id}?tab=cargo`}
              prefetch={false}
              onClick={(e) => keepPlaceOnOpen(e, record.id)}
              className={`${cellLinkClass(textStyle?.color)} ${(record.cargoDimensions ?? []).some((l) => !dimensionLineIsEmpty(l)) ? "font-bold" : "font-medium"}`}
              style={textStyle}
            >
              Click for Preview
            </Link>
          );
        }
        // Party columns \u2014 linked to the customer database (search from 3 characters).
        if (isPartyColumn(col.key)) {
          const nameKey = col.key;
          const idKey = PARTY_ID_FIELD[nameKey];
          return (
            <CustomerCell
              name={record[nameKey]}
              customerId={record[idKey]}
              textStyle={textStyle}
              // Shown the same way (link, card) for a user who may not change it, only not edited; a view's
              // read-only column too (a closed Co-Loading service, group recheck S24-088).
              locked={!!viewReadonly?.includes(col.key) || !canChangeShipmentField(user, record, col.key)}
              customersOnly={nameKey === "customer"}
              // A refused party is rolled back and said (e.g. a company without the Customer role).
              onChange={(name, id, saw) =>
                updateShipment({ id: record.id, data: { ...partyUpdate(nameKey, name, id), expected: linkHeldTo(nameKey, { name: saw.name, id: saw.customerId }) } }).catch((e) =>
                  message.error(saveProblem(e, col.title, name)),
                )
              }
            />
          );
        }
        // Customs "received" ticks \u2014 follow the shipment's documents until set by hand.
        if (isReceivedTick(col.key)) {
          const field = col.key;
          return (
            <Tooltip
              title={
                receivedFollowsDocuments(record, field)
                  ? `Follows the ${RECEIVED_TICKS[field]} document in the shipment \u2014 tick to set it manually`
                  : "Set manually"
              }
            >
              <Checkbox
                checked={receivedValue(record, field)}
                disabled={!!viewReadonly?.includes(field)}
                onChange={() => updateField(record.id, field, toggledReceivedOverride(record, field), record)}
              />
            </Tooltip>
          );
        }
        // Invoice Number(s) / Invoice Value \u2192 the shipment's invoices, shown and edited in a
        // dialog. The value is the invoices' total per currency.
        if (col.key === "commercialInvoice" || col.key === "commercialInvoiceValue") {
          const shown = col.key === "commercialInvoiceValue" ? record.civByCurrency || val : val;
          if (invoiceCellMode(viewReadonly, col.key) === "text") {
            return shown ? <FadeText className="text-slate-700" style={textStyle}>{shown}</FadeText> : <span className={EMPTY}>{"\u2014"}</span>;
          }
          return (
            <button
              onClick={(e) => { e.stopPropagation(); setInvoicesShipment(record); }}
              className={`hover:underline bg-transparent border-none p-0 cursor-pointer text-left ${shown ? "text-slate-700" : EMPTY}`}
              style={shown ? textStyle : undefined}
            >
              {shown || "\u2014"}
            </button>
          );
        }
        // Handled By and Holiday Cover read as the person's name, not the e-mail kept (user council x4);
        // a view that keeps them read-only shows the name too.
        if (col.key === "personInCharge" || col.key === "holidayCover") {
          return (
            <PersonCell
              value={val}
              label={col.title}
              editable={!viewReadonly?.includes(col.key) && canChangeShipmentField(user, record, col.key)}
              style={textStyle}
              onCommit={(value, saw) =>
                emptiesHandledBy(col.key, value, record.personInCharge) ? setEmptying({ shipment: record, saw }) : updateField(record.id, col.key, value, record, undefined, saw)
              }
            />
          );
        }
        // Read-only columns (computed, createdBy\u2026) \u2014 plain text.
        if (col.readonly || viewReadonly?.includes(col.key)) {
          // Dates read as in the editable cells (SH30-4321).
          const shown = col.key === "loadType" ? loadTypeLabel(val, record.freightMode) : isDateColumn(col.key) ? shownDate(val) : val;
          // One line that fades out at the column's edge, whole on hover, as the editable cells (mock test S21-058).
          // The warehouse's own dates say why they can't be typed, empty ones too, across the cell (WHC-2530).
          const why = WAREHOUSE_DATE_FIELDS.has(col.key) ? WAREHOUSE_DATES_BY_WAREHOUSE : undefined;
          return shown ? <FadeText className="text-slate-700" style={textStyle} title={why}>{shown}</FadeText> : <span className={`${EMPTY} ${why ? "block" : ""}`} title={why}>{"\u2014"}</span>;
        }
        // A T1 shipment with its Customs Office chosen keeps its procedure, unless a manager changes
        // it (the server refuses anyone else, as in the shipment's cards).
        if (col.key === "customsProcedure" && customsProcedureLocked(record.customsProcedure, record.customsOffice, canChangeOffice)) {
          return (
            <span className="text-slate-700" style={textStyle} title={CUSTOMS_PROCEDURE_LOCKED_HINT}>
              {val}
            </span>
          );
        }
        // An invoiced shipment keeps the offer it was invoiced from (the server refuses a change too).
        if (col.key === "salesNumber" && salesReferenceLocked(record.invoicingStatus)) {
          return (
            // An empty one too, across the cell: it says why nothing can be typed there.
            <span className={`block ${val ? "text-slate-700" : EMPTY}`} style={val ? textStyle : undefined} title={SALES_REFERENCE_LOCKED_HINT}>
              {val || "\u2014"}
            </span>
          );
        }
        // Everything else \u2014 inline editable (double-click). Text/dropdown/date per column config.
        // The row's Freight Mode lets an air shipment's POL and POD offer airports. A row whose
        // details the user may not change shows the same cells locked (the departments' fields stay
        // open), so dates, statuses, places and contacts read as they do everywhere else.
        return (
          <ShipmentDetailsEditableContext.Provider value={canChangeShipmentDetails(user, record)}>
          <ApprovedByLockedContext.Provider value={isApprovedByLocked(user, record)}>
          <CreditCheckLockedContext.Provider value={isCreditCheckLocked(user, record)}>
          <FreightModeContext.Provider value={record.freightMode ?? undefined}>
          {/* A user is not offered Cancelled Shipment on a job that reads Invoiced (the server refuses it). */}
          <CancelOfferedContext.Provider value={cancelOffered(user?.role, record.invoicingStatus)}>
            <EditableCell
              fieldKey={col.key}
              value={val}
              options={col.key === "status" ? getFilteredStatusOptions(record.tradeDirection) : undefined}
              customerId={record.customerId ?? null}
              contactId={record.customerPicContactId ?? null}
              emailSubject={shipmentEmailSubject(record)}
              onCommit={(fieldKey, value, links, saw) =>
                // Cancelling asks why first; the status and the reason then go in one write. Billing warns first of
                // what the job still lacks.
                asksCancelReason(fieldKey, value, record.status)
                  ? setCancelling({ shipment: record, saw })
                  : asksBillingRelease(fieldKey, value, record.status)
                    ? setReleasing({ shipment: record, status: value, saw })
                    : checksCreditOnGreen(fieldKey, value, record.customerId)
                    ? setGreens((waiting) => [...waiting.filter((g) => g.shipment.id !== record.id), { shipment: record, value, saw }])
                    : dropsCustomsOffice(fieldKey, value, record)
                    ? setLeavingT1({ shipment: record, value, saw })
                    : updateField(record.id, fieldKey, value, record, links, saw)
              }
              placeholder={"\u2014"}
              dateTimeBoxes={false}
              displayClassName="text-slate-700"
              emptyClassName={EMPTY}
              displayStyle={textStyle}
            />
          </CancelOfferedContext.Provider>
          </FreightModeContext.Provider>
          </CreditCheckLockedContext.Provider>
          </ApprovedByLockedContext.Provider>
          </ShipmentDetailsEditableContext.Provider>
        );
      },
    }));

    // Always-visible Documents + Chat columns (independent of the column picker).
    cols.push({
      key: "__docs",
      title: "",
      width: PINNED_ICON_WIDTHS.docs,
      fixed: "right",
      // Paddings tuned so both icons sit centred with 10px left, between and right.
      onCell: () => ({ className: "!pl-1.5 !pr-0.5" }),
      render: (_: unknown, record: ShipmentItem) => (
        <Tooltip title="Documents">
          <button
            onClick={(e) => { e.stopPropagation(); setDocsShipment(record); }}
            className="text-slate-400 hover:text-indigo-600 bg-transparent border-none cursor-pointer p-1"
          >
            <FileTextOutlined />
          </button>
        </Tooltip>
      ),
    });

    cols.push({
      key: "__chat",
      title: "",
      // 4px narrower than the icon columns around it, so the gap to the warning
      // triangle on the right matches the gap to the documents icon on the left.
      width: PINNED_ICON_WIDTHS.chat,
      fixed: "right",
      // The unread badge hangs over the right edge of this narrow cell, above the opaque fixed cell of the
      // warning triangle next to it: that one is lowered, as this one raised would show through the sticky header.
      onCell: () => ({ className: "!pl-0 !pr-0.5" }),
      render: (_: unknown, record: ShipmentItem) => {
        const unread = unreadBy.get(record.id) ?? 0;
        return (
          <Tooltip title={unread ? `Chat — ${unread} unread` : "Chat"}>
            <Badge count={unread} size="small" color="#ef4444" offset={[0, 2]}>
              <button
                onClick={(e) => { e.stopPropagation(); setChatShipment(record); }}
                className={`bg-transparent border-none cursor-pointer p-1 ${unread ? "text-red-500 hover:text-red-600" : "text-slate-400 hover:text-indigo-600"}`}
              >
                <MessageOutlined />
              </button>
            </Badge>
          </Tooltip>
        );
      },
    });

    // Warning triangle: grey by default, amber / red as ETD or ETA gets close while the
    // shipment has not reached its "ready" status (rules in getShipmentUrgency).
    cols.push({
      key: "__alert",
      title: "",
      width: PINNED_ICON_WIDTHS.alert,
      fixed: "right",
      onCell: () => ({ className: "!pl-0 !pr-1.5 !z-[1]" }),
      render: (_: unknown, record: ShipmentItem) => {
        const { level, reason, readyStatus } = getShipmentUrgency(buildRowData(record));
        const tone = level === "critical" ? TRIANGLE_TONES.critical : level === "warning" ? TRIANGLE_TONES.warning : TRIANGLE_TONES.none;
        return (
          <Tooltip title={reason ? <>{reason} <strong>{readyStatus}</strong></> : "No deadline warning"}>
            {/* cf-own-color: the triangle's colour is its meaning, so a red (OBL waiting) row doesn't turn
                a grey "No deadline warning" or an amber one red (user council c2). */}
            <span
              role="img"
              aria-label={reason ? `${reason} ${readyStatus}` : "No deadline warning"}
              className={`cf-own-color inline-flex p-1 ${tone.className}`}
              style={{ "--cf-own-color": tone.color } as React.CSSProperties}
            >
              <WarningFilled />
            </span>
          </Tooltip>
        );
      },
    });

    if (narrow) {
      for (const c of cols) {
        c.fixed = undefined;
        if (String(c.key).startsWith("__")) c.width = UNPINNED_ICON_WIDTH;
      }
    }

    // Each titled column's width can be dragged (not the icon columns). The table is drawn fixed-layout: a dragged
    // column's title still wraps and its cells keep their own look (review of system-22).
    return resizableColumns(cols, { widthOf, resizeProps }, { fixedLayout: true });
  }, [user, canChangeOffice, visible, leadColumn, viewReadonly, rowInfo, updateField, updateShipment, message, unreadBy, detailHref, listQuery, widthOf, resizeProps, keepPlaceOnOpen, narrow, moneyOf]);

  // The table as wide as its columns' widths together (the dragged ones included), drawn with a fixed
  // layout: each column keeps its width instead of growing with a long customer or port, so the default
  // columns end where they were planned to (mock test S21-058).
  const tableWidth = useMemo(
    () => shipmentsTableWidth(columns.filter((c) => !String(c.key).startsWith("__")).map((c) => Number(c.width) || 0)),
    [columns],
  );

  // The first page whenever the result set or page size changes - also when a filter the address holds
  // (Handled By, mode, Trade Direction, customs, invoicing) is set, changed or cleared by its chip.
  const signature = JSON.stringify([search, statusFilter, quick, filterSignature(filters), pageSize, activeTile, addressFiltersKey(searchParams), myJobs]);
  const currentPage = pageFor(chosenPage, signature);

  // Client-side pagination (custom bottom bar so the size selector sits on the left).
  const totalRows = filtered.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(currentPage, pageCount);
  const paged = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize],
  );

  placeNow.current = { page: currentPage, pageSize, signature, selected: selectedKeys, seen: selectedSeen.current };

  // The ticked rows as a file: one the list doesn't hold now is read anew.
  const readShipment = useReadShipment();
  const [exporting, setExporting] = useState(false);
  const exportSelected = async () => {
    setExporting(true);
    try {
      const { rows, gone, missing } = await rowsToExport(selectedKeys, shipments, readShipment);
      if (rows.length && !(await exportCsv(rows))) return;
      // Say so rather than leave a ticked shipment out without a word (SHP-0138).
      if (gone.length > 0) {
        setSelectedKeys((keys) => keys.filter((key) => !gone.includes(String(key))));
        for (const id of gone) selectedSeen.current.delete(id);
        toast.warning(`${gone.length} of the ${selectedKeys.length} selected no longer ${gone.length === 1 ? "exists and was" : "exist and were"} taken off the selection.`);
      }
      if (missing > 0) toast.warning(`${missing} of the ${selectedKeys.length} selected could not be read, so not exported. Export again to retry.`);
    } finally {
      setExporting(false);
    }
  };

  const capped = !!cap && cap.total > cap.shown;
  // The shared writer: same encoding, and cells that would run as a spreadsheet formula are escaped.
  // Its money columns are read first where the list does not have them; a file without them would pass for "no costs", so
  // then there is none. Answers whether there is a file.
  const exportCsv = async (rows: ShipmentItem[]): Promise<boolean> => {
    try {
      const money = showsMoney ? await moneyFor(rows.map((s) => s.id)) : moneyOf;
      downloadCsv(csvFileName(viewKey, businessToday()), csvRows(rows, visible, peopleNames, money));
      return true;
    } catch (e) {
      toast.error(`Could not export: the costs of the shipments could not be loaded - ${apiErrorMessage(e)}`);
      return false;
    }
  };
  const exportListed = async () => {
    // Filtered by a figure not read yet, the list is empty and so would the file be.
    if (filtersMoney && (moneyLoading || moneyError)) {
      toast.warning(`Nothing exported: ${moneyLoading ? "the costs the list is filtered by are still loading" : "the costs the list is filtered by could not be loaded"}`);
      return;
    }
    if (!(await exportCsv(filtered))) return;
    if (capped) toast.info(`The file holds ${filtered.length.toLocaleString("en-US")} of the newest ${cap.shown.toLocaleString("en-US")} shipments. Older ones are not in it.`);
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header: none for a view whose page has its own (an empty title). */}
      {(!view || view.title) && (
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className={PAGE_TITLE}>{view?.title ?? "Shipments"}</h1>
          </div>
          {!view && <OverviewTiles active={activeTile} onSelect={setActiveTile} />}
        </div>
      )}

      {!view && <NeedsAttentionTable />}

      {/* Filters Row */}
      <div className={`${CARD} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
        {/* Actions on the left, search/status/filters/columns/export on the right; wraps on narrow screens */}
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {toolbarLead}
          {onCreateClick && (
            <button
              onClick={onCreateClick}
              className={BTN_PRIMARY}
            >
              <PlusOutlined />
              New Shipment
            </button>
          )}
          {selectionActions?.map((action) => (
            <button
              key={action.label}
              onClick={() => {
                action.onClick(selectedKeys.map(String));
                setSelectedKeys([]);
              }}
              className={action.secondary ? BTN : BTN_PRIMARY}
            >
              {!action.secondary && <PlusOutlined />}
              {action.label}
            </button>
          ))}
          {onAddMasterJob && (
            <button
              onClick={() => {
                onAddMasterJob(selectedKeys.map(String), selectedRows(selectedKeys, shipments, selectedSeen.current).rows);
                // The dialog takes the selection over from here.
                setSelectedKeys([]);
              }}
              className={`${BTN} ${BTN_WRAPS}`}
            >
              Link to Master Job
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 min-w-0 ml-auto">
          <AutoComplete
            value={search}
            onChange={(value) => onSearchChange(value ?? "")}
            onSelect={(value) => rememberSearch(value)}
            onBlur={() => rememberSearch(search)}
            options={recentOptions.length > 0 ? [{ label: "Recent searches", options: recentOptions }] : []}
            className="w-60 max-w-full"
            // Enter searches for what was typed, not for a recent search that holds it.
            defaultActiveFirstOption={false}
          >
            <Input
              placeholder="Search shipments..."
              prefix={<SearchOutlined className="text-slate-400" />}
              onPressEnter={() => rememberSearch(search)}
              allowClear
            />
          </AutoComplete>
          <div className="w-px h-6 bg-slate-200 shrink-0" />
          {!viewKey && (
            <button
              type="button"
              aria-pressed={myJobs}
              onClick={() => setMyJobs(!myJobs)}
              title={myJobs ? "Showing your jobs only: press to show everybody's" : "Show only your jobs: you in Handled By or in Holiday Cover"}
              className={myJobs ? BTN_PRIMARY : BTN}
            >
              My jobs
            </button>
          )}
          {quickColumn ? (
            <Select
              value={quick}
              onChange={setQuick}
              aria-label={COLUMN_MAP.get(quickColumn)?.title}
              options={[
                { value: "all", label: view?.quickFilter?.allLabel ?? "All" },
                ...(COLUMN_MAP.get(quickColumn)?.options ?? []).map((o) => ({ value: o, label: o })),
              ]}
              className="w-44"
            />
          ) : (
            <Select
              value={statusFilter}
              onChange={setStatusFilter}
              options={STATUS_OPTIONS}
              className="w-44"
            />
          )}
          <Popover
            trigger="click"
            placement="bottomRight"
            open={filtersOpen}
            // The name and delete dialogs live outside the popover; clicking in them must not close the filters.
            onOpenChange={(next) => {
              if (!templateNameOpen && !filterTemplateToDelete) setFiltersOpen(next);
            }}
            content={
              <div className="w-[430px] max-w-[calc(100vw-56px)] -m-1">
                <div className="flex items-center gap-3 px-1 pb-2.5 mb-2.5 border-b border-slate-100">
                  <span className="text-[13px] font-semibold text-slate-900 shrink-0">Filter by column</span>
                  <Select
                    size="small"
                    placeholder="Templates"
                    aria-label="Filter templates"
                    className="flex-1 min-w-0"
                    value={activeFilterTemplate?.id}
                    onChange={(id) => {
                      const t = filterTemplates.find((x) => x.id === id);
                      if (t) applyFilters(t.filters);
                    }}
                    options={filterTemplates.map((t) => ({ value: t.id, label: t.name }))}
                    notFoundContent={<span className={HINT}>No templates yet — set filters and press Save.</span>}
                    optionRender={(option) => (
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate">{option.label}</span>
                        <button
                          type="button"
                          aria-label={`Delete template ${String(option.label)}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFilterTemplateToDelete({ id: String(option.value), name: String(option.label) });
                          }}
                          className="shrink-0 flex items-center justify-center w-5 h-5 rounded text-slate-400 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer"
                        >
                          <CloseOutlined className="text-[10px]" />
                        </button>
                      </span>
                    )}
                  />
                  <button
                    onClick={openTemplateName}
                    disabled={activeFilters.length === 0}
                    className={`${BTN} ${BTN_SM}`}
                  >
                    Save
                  </button>
                  <button
                    onClick={() => applyFilters([])}
                    disabled={filters.length === 0}
                    className={`${BTN_GHOST} ${BTN_SM}`}
                  >
                    Clear all
                  </button>
                </div>
                <div className="flex flex-col gap-2">
                    {shownFilters.map((f, i) => {
                      const col = COLUMN_MAP.get(f.key);
                      const isDropdown = col?.type === "dropdown" && !!col.options;
                      return (
                        <div key={i} className="flex items-center gap-1.5">
                          <Select
                            showSearch
                            placeholder="Column"
                            value={f.key || undefined}
                            onChange={(val) => updateFilter(i, { key: val, value: "" })}
                            options={filterColumnOptions}
                            optionFilterProp="label"
                            size="small"
                            className="w-[150px] shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            {isDropdown ? (
                              <Select
                                showSearch
                                allowClear
                                placeholder="Select value"
                                value={f.value || undefined}
                                onChange={(val) => updateFilter(i, { value: val ?? "" })}
                                // Load Type also offers Single Shipment (an air Full Load, as its cell reads); Service
                                // Name also the values typed before it was a list, as the cells show them.
                                options={gridFilterOptions(f.key, () => shipments.map((s) => cellText(s, f.key, peopleNames, moneyOf))).map((o) => ({ value: o, label: o }))}
                                optionFilterProp="label"
                                size="small"
                                className="w-full"
                              />
                            ) : (
                              <Input
                                placeholder="Enter value"
                                value={f.value}
                                onChange={(e) => updateFilter(i, { value: e.target.value })}
                                size="small"
                                allowClear
                              />
                            )}
                          </div>
                          <button
                            onClick={() => removeFilter(i)}
                            aria-label="Remove filter"
                            className={ICON_BTN_GHOST}
                          >
                            <CloseOutlined className="text-[11px]" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                <button
                  onClick={addFilter}
                  className={`${BTN} mt-2.5 w-full border-dashed`}
                >
                  <PlusOutlined className="text-[10px]" /> Add filter
                </button>
              </div>
            }
          >
            <Tooltip title="Filters">
              <Badge count={activeFilters.length} size="small" color="#4f46e5" offset={[-4, 4]}>
                <button
                  aria-label="Filters"
                  className={ICON_BTN}
                >
                  <FilterOutlined />
                </button>
              </Badge>
            </Tooltip>
          </Popover>
          <ColumnPicker
            visible={visible}
            leadColumn={leadColumn}
            onChange={setVisible}
            templates={templates}
            activeTemplateId={activeTemplateId}
            isDirty={isDirty}
            onApplyTemplate={applyTemplate}
            onDeactivate={deactivate}
            onSaveTemplate={saveAsTemplate}
            onDeleteTemplate={deleteTemplate}
            onResetWidths={hasWidths ? resetWidths : undefined}
            onResetColumns={resetColumns}
          />
          <button
            onClick={() => void exportListed()}
            title={capped ? "Export the shipments listed here (visible columns) to CSV; older ones, not listed, are left out" : "Export the filtered shipments (visible columns) to CSV"}
            className={BTN}
          >
            <DownloadOutlined />
            Export CSV
          </button>
        </div>
      </div>

      {/* Bulk action bar (shown when rows are selected) */}
      {selectedKeys.length > 0 && (
        <div className="flex items-center gap-2 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5">
          <span className="text-[13px] text-indigo-700 font-medium">{selectedKeys.length} selected</span>
          <Button
            size="small"
            icon={<DownloadOutlined />}
            loading={exporting}
            onClick={() => void exportSelected()}
          >
            Export CSV
          </Button>
          <Button size="small" type="text" onClick={() => setSelectedKeys([])}>
            Clear
          </Button>
        </div>
      )}

      {/* A saved column set keeps the new defaults (S9-1) from showing: its user is told once (mock council S9-2). */}
      {!viewKey && (
        <NewDefaultColumnsNotice
          scope="shipmentColumns"
          version={SHIPMENT_DEFAULTS_VERSION}
          own={ownColumns ? withFixedColumns(ownColumns) : null}
          defaults={DEFAULT_COLUMNS_DRAWN}
          onReset={resetColumns}
        >
          The ports, Closing, ETD, ETA and Shipment Status now come right after Customer, so the morning check fits the first screen;
          Shipments Month, Year and Department are no longer shown at first. You have columns of your own, so nothing moved for you.
          Columns → Default columns takes the new ones at any time.
        </NewDefaultColumnsNotice>
      )}
      {notice}
      {moneyError && <LoadFailed what="the costs of the shipments" error={moneyError} onRetry={reloadMoney} />}
      {cap && (
        <ListCapNotice
          shown={cap.shown}
          total={cap.total}
          noun="shipments"
          // What looks through every shipment and what only through the rows here, so an older one is not taken for one that does not exist.
          hint={
            quickColumn
              ? `the search looks through all of them; ${COLUMN_MAP.get(quickColumn)?.title}, the column filters and Export CSV cover only these`
              : `the search and the status look through all of them; the column filters and Export CSV cover only these`
          }
        />
      )}

      {/* Table */}
      <div className={`shipments-table ${CARD} overflow-clip`}>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={visible} strategy={horizontalListSortingStrategy}>
            <Table<ShipmentItem>
              dataSource={paged}
              columns={columns}
              rowKey="id"
              loading={isLoading || (filtersMoney && moneyLoading)}
              size="small"
              components={{ header: { cell: DraggableHeaderCell } }}
              pagination={false}
              rowSelection={{
                selectedRowKeys: selectedKeys,
                onChange: handleSelectionChange,
                preserveSelectedRowKeys: true,
                fixed: !narrow,
                columnWidth: TICK_BOX_WIDTH,
              }}
              tableLayout="fixed"
              scroll={{ x: tableWidth }}
              className={CELL_PADDING_CLASS}
              rowClassName={(record) => (rowInfo.get(record.id)?.rowStyle?.color ? "cf-row-fg" : "")}
              onRow={(record) => {
                const fg = rowInfo.get(record.id)?.rowStyle?.color;
                return fg ? { style: { "--cf-row-fg": fg } as React.CSSProperties } : {};
              }}
              locale={{
                emptyText: isError ? (
                  <span role="alert" className="text-red-600">Could not load the shipments, so this is not a real result. Try again in a moment.</span>
                ) : isLoading ? (
                  // Nothing is known yet: it does not say that there are none.
                  "Loading the shipments…"
                ) : capped && shipments.length > 0 ? (
                  `None of the newest ${cap.shown.toLocaleString("en-US")} shipments match. The older ones were not looked through: use the search for them.`
                ) : (
                  "No shipments found"
                ),
              }}
            />
          </SortableContext>
        </DndContext>

        {/* Bottom bar: rows-per-page and what the colours mean on the left, pagination on the right */}
        <div className="flex items-center justify-between gap-3 flex-wrap px-4 py-3 border-t border-slate-100">
          <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-[13px] text-slate-500">
            <span className="flex items-center gap-2">
              <span>Rows per page</span>
              <Select
                value={pageSize}
                onChange={setPageSize}
                options={PAGE_SIZE_OPTIONS.map((n) => ({ value: n, label: String(n) }))}
                className="w-20"
                size="small"
              />
            </span>
            {/* The row colours read as the trade direction without it (user council O15). The Internal
                Reference keeps its department's colour on a red row (cf-own-color), so both halves are
                true on every row (mock council S9-3). */}
            <span className="text-xs">
              <span className="text-red-700">Red text</span> = an import waiting for its original B/L · Internal Reference colour = department:{" "}
              {DEPARTMENT_COLOURS.map((d, i) => (
                <span key={d.label}>
                  {i > 0 && ", "}
                  <span className="font-semibold" style={{ color: d.color }}>
                    {d.label}
                  </span>
                </span>
              ))}
            </span>
          </div>
          <Pagination
            size="small"
            current={safePage}
            pageSize={pageSize}
            total={totalRows}
            showSizeChanger={false}
            onChange={(page) => setChosenPage({ page, signature })}
            showTotal={(total, range) => `${range[0]}-${range[1]} of ${total} entries`}
          />
        </div>
      </div>

      <CommercialInvoicesModal
        shipment={shipments.find((s) => s.id === invoicesShipment?.id) ?? invoicesShipment}
        onClose={() => setInvoicesShipment(null)}
        onSave={(shipment, commercialInvoices, expectedCommercialInvoices) =>
          updateShipment({ id: shipment.id, data: { commercialInvoices, expectedCommercialInvoices } }).catch((e) => {
            toast.error(`Could not save the invoices: ${apiErrorMessage(e)}`);
            throw e;
          })
        }
      />

      <Drawer
        open={!!docsShipment}
        onClose={() => setDocsShipment(null)}
        width={480}
        destroyOnHidden
        classNames={{ body: "!p-0" }}
        title={docsShipment ? `Documents — ${docsShipment.jobNumber ?? docsShipment.id}` : "Documents"}
      >
        {docsShipment && <DocumentsPanel shipmentId={docsShipment.id} />}
      </Drawer>

      <Modal
        open={templateNameOpen}
        title="Save filter template"
        okText="Save"
        cancelText="Cancel"
        width={380}
        centered
        // Opened from inside the filters popover, so it has to sit above it.
        zIndex={1100}
        destroyOnHidden
        confirmLoading={filterTemplateSaving}
        okButtonProps={{ disabled: !templateName.trim() }}
        onOk={submitTemplateName}
        onCancel={() => setTemplateNameOpen(false)}
        afterOpenChange={templateNameFocus.afterOpenChange}
      >
        <Input
          ref={templateNameFocus.ref}
          placeholder="Template name"
          maxLength={60}
          value={templateName}
          onChange={(e) => setTemplateName(e.target.value)}
          onPressEnter={submitTemplateName}
        />
        {filterTemplates.some((t) => t.name.toLowerCase() === templateName.trim().toLowerCase()) && (
          <p className="mt-2 mb-0 text-xs text-amber-600">A template with this name exists — saving will overwrite it.</p>
        )}
      </Modal>

      <Modal
        open={!!filterTemplateToDelete}
        title="Delete template"
        okText="Delete"
        cancelText="Cancel"
        okButtonProps={{ danger: true }}
        width={380}
        centered
        zIndex={1100}
        onOk={() => {
          if (filterTemplateToDelete) deleteFilterTemplate(filterTemplateToDelete.id);
          setFilterTemplateToDelete(null);
        }}
        onCancel={() => setFilterTemplateToDelete(null)}
      >
        Do you really want to delete the filter template <strong>{filterTemplateToDelete?.name}</strong>? This cannot be undone.
      </Modal>

      {emptying && (
        <EmptyHandledByDialog
          job={emptying.shipment}
          reference={emptying.shipment.jobNumber}
          onClose={() => setEmptying(null)}
          onConfirm={() => {
            updateField(emptying.shipment.id, "personInCharge", "", emptying.shipment, undefined, emptying.saw);
            setEmptying(null);
          }}
        />
      )}

      {cancelling && (
        <CancelReasonDialog
          shipmentId={cancelling.shipment.id}
          jobNumber={cancelling.shipment.jobNumber}
          onClose={() => setCancelling(null)}
          onConfirm={(reason) => {
            // The status with its reason, in one write (the status's automations run as for any change).
            updateField(cancelling.shipment.id, "status", CANCELLED_STATUS, cancelling.shipment, cancelUpdate(reason), cancelling.saw);
            setCancelling(null);
          }}
        />
      )}

      {leavingT1 && (
        <LeaveT1Modal
          office={leavingT1.shipment.customsOffice}
          procedure={leavingT1.value}
          onClose={() => setLeavingT1(null)}
          onConfirm={() => {
            updateField(leavingT1.shipment.id, "customsProcedure", leavingT1.value, leavingT1.shipment, undefined, leavingT1.saw);
            setLeavingT1(null);
          }}
        />
      )}

      {releasing && (
        <BillingReleaseDialog
          shipment={releasing.shipment}
          onClose={() => setReleasing(null)}
          onConfirm={() => {
            updateField(releasing.shipment.id, "status", releasing.status, releasing.shipment, undefined, releasing.saw);
            setReleasing(null);
          }}
        />
      )}

      {greening?.shipment.customerId && (
        <GreenCreditCheck
          key={greening.shipment.id}
          customerId={greening.shipment.customerId}
          onClose={() => greenAnswered(greening.shipment.id)}
          onConfirm={(unread) => {
            if (unread) message.warning("Credit could not be checked.");
            updateField(greening.shipment.id, "creditCheck", greening.value, greening.shipment, undefined, greening.saw);
            greenAnswered(greening.shipment.id);
          }}
        />
      )}

      {/* Chat — the shipment's internal conversation; opening it marks it read. */}
      <ShipmentChatDrawer shipment={chatShipment} onClose={() => setChatShipment(null)} />
    </div>
  );
};

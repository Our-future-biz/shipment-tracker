"use client";

import Link from "next/link";
import { Badge, Tooltip } from "antd";
import {
  FileTextOutlined,
  MessageOutlined,
  WarningFilled,
} from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { LINK } from "@/styles/ui";
import {
  getCellConditionalStyle,
  CARRIER_BL_IN_HAND,
  carrierBlInHandText,
  getRowConditionalStyle,
  type CellStyle,
} from "@/lib/columnConfig";
import { formatDate } from "@/lib/date";
import { CANCELLED_STATUS } from "@/lib/enums";
import { compareJobNumbers } from "@/lib/jobNumber";
import {
  NO_SELLING_LINES,
  invoicedAmounts,
  invoicingStatusOf,
  serviceDateKey,
  serviceDateOf,
  type QueueRow,
} from "../_lib/queueColumnModel";
import { linesInvoicedCell } from "../_lib/lineCounts";

export type { QueueRow } from "../_lib/queueColumnModel";

/**
 * The fields the Shipments conditional formatting reads, by Shipments column key. The B/L days are
 * there for the OBL rule (lib/columnConfig waitsForOriginalBl): an OBL whose originals or telex
 * release came is in hand, and its row is not red (n22).
 */
export function queueRowData(r: QueueRow): Record<string, string> {
  return {
    jobNumber: r.jobNumber,
    department: r.department,
    houseBolType: r.houseBolType,
    masterBolType: r.masterBolType,
    originalsReceivedDate: r.originalsReceivedDate ?? "",
    telexReleaseReceivedDate: r.telexReleaseReceivedDate ?? "",
    [CARRIER_BL_IN_HAND]: carrierBlInHandText(r.carrierBlInHand),
    tradeDirection: r.tradeDirection,
    status: r.shipmentStatus,
    invoicingStatus: invoicingStatusOf(r),
    estimatedDeparture: r.estimatedDeparture ?? "",
    estimatedArrival: r.estimatedArrival ?? "",
    actualDeliveryDate: r.actualDeliveryDate ?? "",
  };
}

export interface RowInfo {
  rowData: Record<string, string>;
  rowStyle: CellStyle | null;
}

/** Row data and the whole-row style (an OBL not in hand = red text) per shipment, computed once per list. */
export const queueRowInfo = (rows: QueueRow[]) =>
  new Map<string, RowInfo>(
    rows.map((r) => {
      const rowData = queueRowData(r);
      return [r.shipmentId, { rowData, rowStyle: getRowConditionalStyle(rowData) }];
    }),
  );

type Info = Map<string, RowInfo>;

const styleOf = (key: string, value: string, info: Info, r: QueueRow) =>
  getCellConditionalStyle(key, value, info.get(r.shipmentId)?.rowData ?? {});

// As on Shipments: the tint is a background image, so the opaque white of fixed cells cannot
// hide it and the row hover colour still shows under it.
// `key` is the Shipments column whose rule applies; a function when it depends on the row.
const tint =
  (key: string | ((r: QueueRow) => string), valueOf: (r: QueueRow) => string, info: Info) =>
  (r: QueueRow) => {
    const bg = styleOf(
      typeof key === "string" ? key : key(r),
      valueOf(r),
      info,
      r,
    )?.backgroundColor;
    return bg ? { style: { backgroundImage: `linear-gradient(${bg}, ${bg})` } } : {};
  };

// Cells whose text can run long are capped at the column's width (less its 8px side paddings):
// with fixed columns and scroll x "max-content" antd lays the table out "auto", where a column
// otherwise grows to its longest value. The full text is the title. A column the user dragged to a
// width of its own tells it to its cells (hooks/useColumnWidths --col-w): the text then fills that.
const capped = (width: number) => ({ maxWidth: `calc(var(--col-w, ${width}px) - 16px)` });

const SERVICE_DATE_TITLE = {
  estimatedDeparture: "Estimated Departure",
  estimatedArrival: "Estimated Arrival",
  actualDeliveryDate: "Delivered",
} as const;

// Share of the selling lines invoiced; a job without lines sorts last.
const lineShare = (r: QueueRow) => (r.sellingLines ? r.invoicedLines / r.sellingLines : 2);

/**
 * The customer as the Shipments grid shows it (CustomerCell, read only): a link to the customer's
 * page when the job is linked to the Customer Database, plain text when the name was only typed.
 * No "!" on the colours, so an OBL row's red (.cf-row-fg) still wins, as on Shipments.
 */
function CustomerName({
  customerId,
  name,
  width,
}: {
  customerId: string | null;
  name: string;
  width: number;
}) {
  if (!name) return EMPTY_CELL;
  return (
    <span className="block truncate" style={capped(width)} title={name}>
      {customerId ? (
        <Link
          href={`/customers/${customerId}`}
          className="text-indigo-600 hover:!underline font-medium"
          // the row opens the job: the click must not open that as well
          onClick={(e) => e.stopPropagation()}
        >
          {name}
        </Link>
      ) : (
        <span className="text-slate-700">{name}</span>
      )}
    </span>
  );
}

interface QueueColumnsArgs {
  info: Info;
  /** The page URL that opens a job in Invoicing (?shipment=…), keeping the queue's tab and filters. */
  jobHref: (shipmentId: string) => string;
  /** Opens the job's Documents / Chat drawer, as the row icons on Shipments do. */
  onDocs: (r: QueueRow) => void;
  onChat: (r: QueueRow) => void;
  /** Unread chat messages per shipment id, for the red badge on the chat icon. */
  unreadBy: Map<string, number>;
  /** To bill: a job without a selling line says so, as there is nothing to invoice. */
  flagMissingLines?: boolean;
}

// Widths: Internal Reference and Invoicing Status as on Shipments (lib/columnConfig.ts); the rest
// trimmed to their headers and usual values, so every column fits a 1440px screen with the sidebar
// open (a card of about 1114px) without scrolling sideways. Longer names and statuses are cut
// with an ellipsis and keep the full text as their title. Invoicing Status is as wide as its title with
// the sort arrow, and Invoices holds an amount (user council B14: "INVOICING STATU…", "INV2026CZ…" with no
// amount at 1440 px); DUZP gave up what a date doesn't use.
const W = {
  // CZPROJECT00000023 in bold monospace, as on Shipments.
  job: 170,
  customer: 150,
  direction: 105,
  date: 110,
  duzp: 96,
  invoices: 120,
  lines: 122,
  invoicing: 150,
  open: 88,
};

export function queueColumns({
  info,
  jobHref,
  onDocs,
  onChat,
  unreadBy,
  flagMissingLines = false,
}: QueueColumnsArgs): ColumnsType<QueueRow> {
  return [
    {
      key: "jobNumber",
      title: "Internal Reference",
      width: W.job,
      fixed: "left",
      ellipsis: true,
      sorter: (a, b) => compareJobNumbers(a.jobNumber, b.jobNumber),
      onCell: tint("jobNumber", (r) => r.jobNumber, info),
      render: (_, r) => {
        const s = styleOf("jobNumber", r.jobNumber, info, r);
        // An OBL row is red throughout, so the link's own indigo (LINK) steps aside for it.
        const coloured = !!s?.color || !!info.get(r.shipmentId)?.rowStyle?.color;
        const link = (
          <Link
            href={jobHref(r.shipmentId)}
            scroll={false}
            onClick={(e) => e.stopPropagation()}
            className={`tabular-nums ${coloured ? "hover:!underline" : LINK} ${s?.fontWeight ? "" : "font-bold"}`}
            style={{ color: s?.color, fontWeight: s?.fontWeight }}
          >
            {r.jobNumber || "—"}
          </Link>
        );
        // A cancelled job with an open invoice and a charge on none (mock council S5-1, answer R10): listed in To bill
        // and All, marked so - a cancellation fee to bill or a prepayment to credit is still open.
        if (r.shipmentStatus !== CANCELLED_STATUS) return link;
        return (
          <span className="inline-flex items-center gap-1.5" title="Cancelled job: bill what is still owed or credit the invoice">
            {link}
            <span
              className="cf-own-color text-xs font-medium text-red-600"
              style={{ "--cf-own-color": "var(--color-red-600)" } as React.CSSProperties}
            >
              Cancelled
            </span>
          </span>
        );
      },
    },
    {
      key: "customer",
      title: "Customer",
      width: W.customer,
      ellipsis: true,
      sorter: (a, b) => (a.customer || "\uffff").localeCompare(b.customer || "\uffff", "cs"),
      render: (_, r) => (
        <CustomerName customerId={r.customerId} name={r.customer} width={W.customer} />
      ),
    },
    {
      key: "tradeDirection",
      title: "Trade Direction",
      width: W.direction,
      ellipsis: true,
      render: (_, r) =>
        r.tradeDirection ? <span className="text-slate-700">{r.tradeDirection}</span> : EMPTY_CELL,
    },
    {
      // The date the job is billed by, the list's default order (BillingQueue sorts all rows by it).
      key: "serviceDate",
      title: "ETD / ETA",
      width: W.date,
      ellipsis: true,
      defaultSortOrder: "ascend",
      // the default order is always one of the two arrows
      sortDirections: ["ascend", "descend"],
      sorter: (a, b) => (serviceDateOf(a) || "9999").localeCompare(serviceDateOf(b) || "9999"),
      // tinted by the date it shows, with the Shipments rule of that date's column (past = green, bold)
      onCell: tint(serviceDateKey, serviceDateOf, info),
      render: (_, r) => {
        const key = serviceDateKey(r);
        const v = r[key];
        if (!v) return EMPTY_CELL;
        const s = styleOf(key, v, info, r);
        return (
          <span
            className="text-slate-700"
            style={{ color: s?.color, fontWeight: s?.fontWeight }}
            title={SERVICE_DATE_TITLE[key]}
          >
            {formatDate(v)}
          </span>
        );
      },
    },
    {
      // The tax date as the job detail shows it: the newest open invoice's, else the next one's default.
      key: "duzp",
      title: "DUZP",
      width: W.duzp,
      ellipsis: true,
      sorter: (a, b) => (a.duzp || "9999").localeCompare(b.duzp || "9999"),
      render: (_, r) => (r.duzp ? <span className="text-slate-700">{formatDate(r.duzp)}</span> : EMPTY_CELL),
    },
    {
      key: "invoices",
      title: "Invoices",
      width: W.invoices,
      ellipsis: true,
      render: (_, r) => {
        if (r.invoiceNumbers.length > 0) {
          const amounts = invoicedAmounts(r);
          return (
            // focusable, so the amounts open by keyboard too; screen readers read them as text.
            // The numbers lead the tooltip as well: in this width a second one is cut off.
            <Tooltip
              title={
                <>
                  {r.invoiceNumbers.join(", ")}
                  {amounts && <div>{amounts}</div>}
                </>
              }
              trigger={["hover", "focus"]}
            >
              <span tabIndex={0} className="block tabular-nums text-slate-700" style={capped(W.invoices)}>
                <span className="block truncate">{r.invoiceNumbers.join(", ")}</span>
                {/* what they were issued for, under the numbers (user council B14) */}
                {amounts && <span className="block truncate text-xs text-slate-500">{amounts}</span>}
              </span>
            </Tooltip>
          );
        }
        if (r.rowsToBill > 0) {
          return (
            <span className="text-slate-500">{`${r.rowsToBill} line${r.rowsToBill !== 1 ? "s" : ""}`}</span>
          );
        }
        return EMPTY_CELL;
      },
    },
    {
      // How many of the job's selling lines are on an open invoice: green when all are, red otherwise.
      key: "invoicedLines",
      title: "Lines Invoiced",
      width: W.lines,
      align: "center",
      sorter: (a, b) => lineShare(a) - lineShare(b),
      render: (_, r) => {
        const cell = linesInvoicedCell(r);
        if (!cell && flagMissingLines) {
          return (
            <span
              className="cf-own-color text-xs font-medium text-amber-700"
              style={{ "--cf-own-color": "var(--color-amber-700)" } as React.CSSProperties}
              title="Nothing to invoice: add the selling lines on the job's Costs tab"
            >
              {NO_SELLING_LINES}
            </span>
          );
        }
        if (!cell) return EMPTY_CELL;
        return (
          <span title={cell.title} className="inline-flex items-center gap-1.5">
            {cell.count && (
              <span
                // cf-own-color: the count's colour is its meaning, so it keeps it on an OBL row's red text
                className={`cf-own-color tabular-nums font-semibold ${cell.done ? "text-emerald-600" : "text-red-600"}`}
                style={{ "--cf-own-color": cell.done ? "var(--color-emerald-600)" : "var(--color-red-600)" } as React.CSSProperties}
              >
                {cell.count}
              </span>
            )}
            {/* A credit owed (M3): the job reads Invoiced, and the customer is owed it until a credit note gives it. */}
            {cell.creditOwed && (
              <span
                className="cf-own-color text-xs font-medium text-amber-700"
                style={{ "--cf-own-color": "var(--color-amber-700)" } as React.CSSProperties}
              >
                credit owed
              </span>
            )}
            {/* A charge not ticked for Invoice (mock council S5-3): it keeps the job here, but issuing skips it. */}
            {cell.notTicked && (
              <span
                className="cf-own-color text-xs font-medium text-amber-700"
                style={{ "--cf-own-color": "var(--color-amber-700)" } as React.CSSProperties}
              >
                {cell.notTicked}
              </span>
            )}
          </span>
        );
      },
    },
    {
      key: "invoicingStatus",
      title: "Invoicing Status",
      width: W.invoicing,
      ellipsis: true,
      sorter: (a, b) => invoicingStatusOf(a).localeCompare(invoicingStatusOf(b)),
      onCell: tint("invoicingStatus", invoicingStatusOf, info),
      render: (_, r) => <span className="text-slate-700">{invoicingStatusOf(r)}</span>,
    },
    {
      key: "__open",
      title: <span className="sr-only">Actions</span>,
      width: W.open,
      fixed: "right",
      align: "center",
      onCell: () => ({ className: "!px-1.5" }),
      render: (_, r) => {
        const unread = unreadBy.get(r.shipmentId) ?? 0;
        return (
          <span className="inline-flex items-center gap-0.5">
            {/* Documents and Chat as on Shipments; the click must not open the row */}
            <Tooltip title="Documents">
              <button
                type="button"
                aria-label={`Documents of ${r.jobNumber}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onDocs(r);
                }}
                className="text-slate-400 hover:text-indigo-600 bg-transparent border-none cursor-pointer p-1 leading-[21px]"
              >
                <FileTextOutlined />
              </button>
            </Tooltip>
            <Tooltip title={unread ? `Chat — ${unread} unread` : "Chat"}>
              <Badge count={unread} size="small" color="#ef4444" offset={[0, 2]}>
                <button
                  type="button"
                  aria-label={
                    unread ? `Chat of ${r.jobNumber}, ${unread} unread` : `Chat of ${r.jobNumber}`
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onChat(r);
                  }}
                  className={`bg-transparent border-none cursor-pointer p-1 leading-[21px] ${unread ? "text-red-500 hover:text-red-600" : "text-slate-400 hover:text-indigo-600"}`}
                >
                  <MessageOutlined />
                </button>
              </Badge>
            </Tooltip>
            {/* Warning triangle as on Shipments; the invoicing rules come later, so for now it
                shows the Shipments "no warning" look (grey). */}
            <Tooltip title="No invoicing warning">
              <span
                role="img"
                aria-label="No invoicing warning"
                className="inline-block p-1 leading-[21px] text-slate-400"
              >
                <WarningFilled />
              </span>
            </Tooltip>
          </span>
        );
      },
    },
  ];
}

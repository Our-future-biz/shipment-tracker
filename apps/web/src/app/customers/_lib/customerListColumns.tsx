import type { ReactNode } from "react";
import { Tooltip } from "antd";
import type { CustomerItem } from "@/hooks/useCustomers";
import { businessDayOf, formatDate } from "@/lib/date";
import { csvTable, type CsvMoney } from "@/lib/csv";
import { CustomerAccountTypeBadge } from "../_components/CustomerAccountTypeBadge";
import { CustomerStatusDot } from "../_components/CustomerStatusDot";
import { CustomerRoleBadges } from "../_components/CustomerRoleBadges";
import { SupplierRatingStars } from "../_components/SupplierRatingStars";
import { SUPPLIER_STATUSES, shownStatus } from "@/lib/supplierStatus";
import { SalesOwnerText } from "../_components/SalesOwnerText";
import { UserNameText } from "../_components/UserNameText";
import { matchesGridFilters } from "@/components/gridFilters";
import { CUSTOMER_LABELS, CUSTOMER_ROLE_LABELS, CUSTOMER_ROLES, CUSTOMER_STATUSES, PAYMENT_TERMS } from "./constants";
import { hasSupplierRole, type ListView } from "./customerListViews";
import { marginText, moneyAmount, moneyText, rowMargin, type CustomerListRow, type RowMoney } from "./customerListMoney";
import { fmtMoney } from "./customerMoney";
import { EMPTY_CELL } from "./customerTable";

// The columns of the Customer Database list, in their order. Each says how its cell looks (`render`) and
// what text the "Filter by column" filters match in it and the CSV export writes (`text`); `options` give a
// filter a list of values to pick from. Only this list uses them: nothing here is shared with the shipment grids.

/** The keys the list can be sorted by (?sort=, a leading "-" for descending). */
export const SORT_KEYS = ["name", "status", "owner", "rating", "revenue", "margin", "activity", "lastContact", "created"] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface CustomerListColumn {
  key: string;
  title: string;
  width: number;
  align?: "right";
  /** Sortable by this key; the first click sorts this way. */
  sort?: { key: SortKey; firstClick: "ascend" | "descend" };
  render: (customer: CustomerListRow) => ReactNode;
  text: (customer: CustomerListRow) => string;
  /** A money column's amount, which the CSV export writes as a number beside its currency (lib/csv). */
  money?: (customer: CustomerListRow) => CsvMoney | null;
  options?: readonly string[];
}

const money = (value: number, currency: string) => (
  <span className="text-slate-700 tabular-nums">{fmtMoney(value, currency)}</span>
);
// A figure worked out from Costs: "…" on its way, "!" when it could not be read, a dash with the reason when it is not known.
const costsFigure = (m: RowMoney | undefined, known: (m: Extract<RowMoney, { state: "known" }>) => ReactNode): ReactNode => {
  if (m?.state === "known") return known(m);
  if (m?.state === "failed") {
    return (
      <Tooltip title="Could not load the figures">
        <span className="text-red-500">!</span>
      </Tooltip>
    );
  }
  if (m?.state === "unknown") return <Tooltip title={m.why}>{EMPTY_CELL}</Tooltip>;
  return "…";
};
const plain = (value: string) => value || EMPTY_CELL;
// Rows are one line, and each column as wide as its widest cell. Free text that may run long is
// cut at this width with "…" and shown whole on hover, so one long note does not stretch the list.
const clipped = (value: string, maxWidth: "max-w-[240px]" | "max-w-[320px]") =>
  value ? (
    <span className={`block truncate ${maxWidth}`} title={value}>
      {value}
    </span>
  ) : (
    EMPTY_CELL
  );
// A timestamp as its day on the company's (Prague) calendar, not the viewer's.
const day = (iso: string | null | undefined) => (iso ? formatDate(businessDayOf(iso)) : "");
// Who rated a supplier and on which day.
const ratedBy = (c: CustomerItem) => (c.supplierRatingBy ? `${c.supplierRatingBy} · ${day(c.supplierRatingAt)}` : "");

/** Always shown, first: the customer's name, which opens its page. Rendered by the list itself. */
export const NAME_COLUMN_KEY = "companyName";

export const CUSTOMER_LIST_COLUMNS: CustomerListColumn[] = [
  {
    key: NAME_COLUMN_KEY,
    title: "Customer",
    width: 230,
    sort: { key: "name", firstClick: "ascend" },
    // The list draws this cell itself (logo and link); the column still needs a fallback.
    render: (c) => c.companyName || c.ico,
    text: (c) => c.companyName,
  },
  {
    key: "ico",
    title: "IČO / Reg. no.",
    width: 110,
    render: (c) => <span className="tabular-nums text-xs">{plain(c.ico)}</span>,
    text: (c) => c.ico,
  },
  {
    key: "dic",
    title: "DIČ / VAT ID",
    width: 120,
    render: (c) => <span className="tabular-nums text-xs">{plain(c.dic)}</span>,
    text: (c) => c.dic,
  },
  {
    key: "country",
    title: "Country",
    width: 78,
    render: (c) => plain(c.country),
    text: (c) => c.country,
  },
  { key: "city", title: "City", width: 120, render: (c) => plain(c.city), text: (c) => c.city },
  {
    key: "roles",
    title: "Roles",
    width: 170,
    render: (c) => <CustomerRoleBadges roles={c.roles} withCustomer oneLine />,
    text: (c) => c.roles.map((role) => CUSTOMER_ROLE_LABELS[role]).join(", "),
    options: Object.values(CUSTOMER_ROLE_LABELS),
  },
  {
    key: "supplierRating",
    title: "Rating",
    width: 120,
    // Best first on the first click: 5 down to 1, not rated, then 0 (customerListViews.ratingRank).
    sort: { key: "rating", firstClick: "descend" },
    // A company that is no supplier has no rating: an empty cell, not "Not rated".
    render: (c) => (hasSupplierRole(c.roles) ? <SupplierRatingStars rating={c.supplierRating} /> : EMPTY_CELL),
    text: (c) => (!hasSupplierRole(c.roles) ? "" : c.supplierRating === null ? "Not rated" : `${c.supplierRating}/5`),
    options: ["5/5", "4/5", "3/5", "2/5", "1/5", "0/5", "Not rated"],
  },
  {
    key: "supplierRatingBy",
    title: "Rated",
    width: 200,
    // Who rated by name, as the Sales Owner column shows its user (CDB#18); the export keeps the e-mail.
    render: (c) =>
      c.supplierRatingBy ? (
        <span className="text-xs text-slate-500">
          <UserNameText email={c.supplierRatingBy} /> · {day(c.supplierRatingAt)}
        </span>
      ) : (
        EMPTY_CELL
      ),
    text: ratedBy,
  },
  {
    key: "supplierRatingReason",
    title: "Rating reason",
    width: 220,
    render: (c) => clipped(c.supplierRatingReason, "max-w-[320px]"),
    text: (c) => c.supplierRatingReason,
  },
  {
    key: "salesOwner",
    title: "Sales Owner",
    width: 130,
    sort: { key: "owner", firstClick: "ascend" },
    // The owner user's e-mail; a typed name no user was matched to is marked, so it is picked again.
    render: (c) => (c.salesOwner.trim() ? <SalesOwnerText owner={c.salesOwner} linked={!!c.salesOwnerUserId} /> : EMPTY_CELL),
    text: (c) => c.salesOwner,
  },
  {
    key: "label",
    title: "Account Type",
    width: 146,
    render: (c) => <CustomerAccountTypeBadge label={c.label} />,
    text: (c) => c.label,
    options: CUSTOMER_LABELS,
  },
  {
    key: "status",
    title: "Status",
    width: 100,
    sort: { key: "status", firstClick: "ascend" },
    render: (c) => <CustomerStatusDot status={shownStatus(c)} />,
    text: (c) => shownStatus(c),
    options: [...CUSTOMER_STATUSES, ...SUPPLIER_STATUSES],
  },
  {
    key: "paymentTerms",
    title: "Payment Terms",
    width: 120,
    render: (c) => plain(c.paymentTerms),
    text: (c) => c.paymentTerms,
    options: PAYMENT_TERMS,
  },
  {
    key: "currency",
    title: "Currency",
    width: 84,
    render: (c) => plain(c.currency),
    text: (c) => c.currency,
  },
  {
    key: "creditLimit",
    title: "Credit Limit",
    width: 116,
    align: "right",
    render: (c) => (c.creditLimit > 0 ? money(c.creditLimit, c.currency) : EMPTY_CELL),
    // Filters match the text as shown ("12,500 EUR"), so what the user reads is what they can type.
    text: (c) => (c.creditLimit > 0 ? fmtMoney(c.creditLimit, c.currency) : ""),
    money: (c) => (c.creditLimit > 0 ? { amount: c.creditLimit, currency: c.currency } : null),
  },
  // Revenue, Profit and Margin are rolled up from the company's shipments' Costs at ČNB rates, in its own currency,
  // the same figures as on its page (customerListMoney): cancelled shipments left out, sorted per currency.
  {
    key: "totalRevenue",
    title: "Revenue (rollup)",
    width: 116,
    align: "right",
    sort: { key: "revenue", firstClick: "descend" },
    render: (c) => costsFigure(c.money, (m) => money(m.revenue, m.currency)),
    text: (c) => moneyText(c.money, "revenue"),
    money: (c) => moneyAmount(c.money, "revenue"),
  },
  {
    key: "totalProfit",
    title: "Profit (rollup)",
    width: 116,
    align: "right",
    render: (c) => costsFigure(c.money, (m) => money(m.profit, m.currency)),
    text: (c) => moneyText(c.money, "profit"),
    money: (c) => moneyAmount(c.money, "profit"),
  },
  {
    key: "margin",
    title: "Margin",
    width: 90,
    align: "right",
    sort: { key: "margin", firstClick: "descend" },
    render: (c) =>
      costsFigure(c.money, (m) => {
        const margin = rowMargin(m);
        return margin === null ? EMPTY_CELL : <span className="text-slate-700 tabular-nums">{margin}%</span>;
      }),
    text: (c) => marginText(c.money),
  },
  {
    key: "totalShipments",
    title: "Shipments",
    width: 96,
    align: "right",
    render: (c) => c.totalShipments,
    text: (c) => String(c.totalShipments),
  },
  {
    // The latest shipment of the customer (its ETA, else when it was created), which is what it measures.
    key: "lastActivityDate",
    title: "Last shipment",
    width: 118,
    sort: { key: "activity", firstClick: "descend" },
    render: (c) => formatDate(c.lastActivityDate) || EMPTY_CELL,
    text: (c) => formatDate(c.lastActivityDate),
  },
  {
    key: "lastContactAt",
    title: "Last contact",
    width: 118,
    sort: { key: "lastContact", firstClick: "descend" },
    // The newest entry of the company's Communication tab.
    render: (c) => day(c.lastContactAt) || EMPTY_CELL,
    text: (c) => day(c.lastContactAt),
  },
  {
    key: "createdAt",
    title: "Created",
    width: 110,
    sort: { key: "created", firstClick: "descend" },
    render: (c) => day(c.createdAt) || EMPTY_CELL,
    text: (c) => day(c.createdAt),
  },
  {
    key: "companyWebsite",
    title: "Website",
    width: 160,
    render: (c) => clipped(c.companyWebsite, "max-w-[240px]"),
    text: (c) => c.companyWebsite,
  },
];

export const CUSTOMER_COLUMN_MAP = new Map(CUSTOMER_LIST_COLUMNS.map((c) => [c.key, c]));

/** The columns a user sees in the Customers view until they choose their own (as Martin laid the list out on 2026-10-15, with Last contact). */
export const DEFAULT_CUSTOMER_COLUMNS = [
  NAME_COLUMN_KEY,
  "country",
  "status",
  "label",
  "salesOwner",
  "city",
  "totalShipments",
  "lastActivityDate",
  "lastContactAt",
  "paymentTerms",
  "totalProfit",
  "createdAt",
];

/** The columns of each view until the user chooses their own (Council Outlay 7). */
export const DEFAULT_VIEW_COLUMNS: Record<ListView, string[]> = {
  customers: DEFAULT_CUSTOMER_COLUMNS,
  // Status shows "In use" / "Not in use", so the suppliers not picked any more are told apart (K15).
  suppliers: [NAME_COLUMN_KEY, "roles", "status", "supplierRating", "supplierRatingBy", "country", "city", "lastContactAt"],
  all: [NAME_COLUMN_KEY, "roles", "status", "supplierRating", "country", "city", "salesOwner", "lastActivityDate"],
};

/** A stored column list as the list uses it: known keys only, each once, the name first. */
export function normalizeCustomerColumns(keys: readonly string[]): string[] {
  const known = keys.filter(
    (key, i) => CUSTOMER_COLUMN_MAP.has(key) && keys.indexOf(key) === i && key !== NAME_COLUMN_KEY,
  );
  return [NAME_COLUMN_KEY, ...known];
}

/** The text of a customer's cell in a column, for the filters (and, through `text`, the CSV export). */
export const customerCellText = (customer: CustomerListRow, key: string): string =>
  CUSTOMER_COLUMN_MAP.get(key)?.text(customer) ?? "";

// The role a Roles filter names; "Customer" is what Direct Account was called until 30 Dec 2026, in filters kept from then.
const roleNamed = (value: string): CustomerListRow["roles"][number] | undefined => {
  const name = value.trim().toLowerCase();
  if (name === "customer") return "customer";
  return CUSTOMER_ROLES.find((role) => CUSTOMER_ROLE_LABELS[role].toLowerCase() === name);
};

/**
 * Whether a company passes the column filters. A Roles filter that names a role finds the companies with that very
 * role: "Agent" is not every "Handling agent", nor "Haulier" every "First / last mile haulier".
 */
export const matchesCustomerFilters = (customer: CustomerListRow, filters: readonly { key: string; value: string }[]): boolean =>
  filters.every((f) => {
    const role = f.key === "roles" ? roleNamed(f.value) : undefined;
    return role ? customer.roles.includes(role) : matchesGridFilters(customer, [f], customerCellText);
  });

/**
 * A CSV file of these customers in the columns shown, in their order: the headings, then a line per
 * customer with the text the filters match, an amount as a number beside its currency. The name column is headed as the view calls it.
 */
export function customerCsvRows(customers: readonly CustomerListRow[], keys: readonly string[], nameTitle: string): string[][] {
  const columns = keys.flatMap((key) => CUSTOMER_COLUMN_MAP.get(key) ?? []);
  return csvTable(customers, columns.map((c) => (c.key === NAME_COLUMN_KEY ? { ...c, title: nameTitle } : c)));
}

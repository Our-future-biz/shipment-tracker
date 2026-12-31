"use client";

import { btnDefault } from "@/components/buttons";
import { useAuth } from "@/lib/auth/AuthContext";
import { isTruckingManager } from "../_lib/roles";
import { PohodaExportModal } from "../haulier-invoices/_components/PohodaExportModal";
import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Tooltip } from "antd";
import { PlusOutlined } from "@ant-design/icons";
import { AppGrid, type AppGridColumn } from "@/components/AppGrid";
import { ListCapNotice } from "@/components/ListCapNotice";
import { amountsText } from "@/lib/amounts";
import { formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useCreateHaulierInvoice, useHaulierInvoices, type HaulierInvoice } from "@/hooks/useTruckingMoney";
import { BTN_PRIMARY, CHIP, CHIP_ON, LINK, REF } from "@/styles/ui";
import { INVOICE_STATUS_CHIP, INVOICE_STATUS_ORDER, INVOICE_VIEWS, differenceText, haulierInvoiceHref, listTotal, overdueText } from "../_lib/haulierInvoices";
import { formatMoney } from "../_lib/tariffs";
import { HaulierInvoiceEntryModal } from "../haulier-invoices/_components/HaulierInvoiceEntryModal";
import { TruckingStatusChip } from "./TruckingStatusChip";
import { LOADING_TEXT, byText, dash, pragueDate } from "../_lib/format";
import { IN_POHODA, NOT_IN_POHODA, pohodaState } from "../_lib/pohodaExport";


const COLUMNS: AppGridColumn<HaulierInvoice>[] = [
  {
    key: "number",
    title: "Invoice no.",
    text: (i) => i.invoiceNumber,
    sorter: (a, b) => byText(a.invoiceNumber, b.invoiceNumber),
    render: (_, i) => (
      <span className="inline-flex flex-col">
        <Link href={haulierInvoiceHref(i.id)} onClick={(e) => e.stopPropagation()} className={`${LINK} ${REF} font-semibold`}>
          {i.invoiceNumber}
        </Link>
        {/* The haulier's credit note to one of its invoices (Owl Council 3, F4 · H4). */}
        {i.creditsInvoice && <span className="text-[11px] text-violet-700">Credit note to {i.creditsInvoice.invoiceNumber}</span>}
        {i.creditOwed.length > 0 && <span className="text-[11px] text-amber-700">Credit owed back</span>}
      </span>
    ),
  },
  { key: "haulier", title: "Haulier", text: (i) => i.haulierName, sorter: (a, b) => byText(a.haulierName, b.haulierName) },
  {
    key: "status",
    title: "Status",
    text: (i) => INVOICE_STATUS_CHIP[i.status].label,
    filterOptions: INVOICE_STATUS_ORDER.map((s) => INVOICE_STATUS_CHIP[s].label),
    sorter: (a, b) => INVOICE_STATUS_ORDER.indexOf(a.status) - INVOICE_STATUS_ORDER.indexOf(b.status),
    render: (_, i) =>
      i.status === "BLOCKED" && i.blockReasons.length ? (
        <Tooltip title={i.blockReasons.join(" · ")}>
          <span className="inline-flex flex-col gap-0.5">
            <TruckingStatusChip chip={INVOICE_STATUS_CHIP[i.status]} />
            <span className="max-w-[260px] truncate text-[11px] text-red-600">{i.blockReasons.join(" · ")}</span>
          </span>
        </Tooltip>
      ) : (
        <TruckingStatusChip chip={INVOICE_STATUS_CHIP[i.status]} />
      ),
  },
  { key: "issue", title: "Issued", text: (i) => formatDate(i.issueDate), sorter: (a, b) => byText(a.issueDate, b.issueDate) },
  {
    key: "due",
    title: "Due",
    text: (i) => [formatDate(i.dueDate), overdueText(i)].filter(Boolean).join(" · "),
    sorter: (a, b) => byText(a.dueDate ?? "9999", b.dueDate ?? "9999"),
    render: (_, i) =>
      i.daysOverdue > 0 ? (
        <span className="inline-flex flex-col">
          {formatDate(i.dueDate)}
          <span className="text-[11px] font-semibold text-red-600">{overdueText(i)}</span>
        </span>
      ) : (
        formatDate(i.dueDate) || dash
      ),
  },
  { key: "net", title: "Without VAT", text: (i) => formatMoney(i.totalNet, i.currency), money: (i) => ({ amount: i.totalNet, currency: i.currency }), sorter: (a, b) => a.totalNet - b.totalNet },
  { key: "withVat", title: "With VAT", text: (i) => formatMoney(i.totalGross, i.currency), money: (i) => ({ amount: i.totalGross, currency: i.currency }), sorter: (a, b) => a.totalGross - b.totalGross },
  {
    key: "difference",
    title: "Difference",
    text: (i) => differenceText(i.difference, i.currency),
    money: (i) => ({ amount: i.difference, currency: i.currency }),
    sorter: (a, b) => Math.abs(a.difference) - Math.abs(b.difference),
    render: (_, i) => <span className={i.difference ? "font-semibold text-amber-700" : "text-emerald-700"}>{differenceText(i.difference, i.currency)}</span>,
  },
  // An approved document that is in no export yet (Test Council S11-04): filter the column by "Not in Pohoda".
  {
    key: "pohoda",
    title: "Pohoda",
    text: pohodaState,
    filterOptions: [NOT_IN_POHODA, IN_POHODA],
    exactFilter: true,
    sorter: (a, b) => byText(pohodaState(a), pohodaState(b)),
    render: (_, i) =>
      i.status !== "APPROVED" ? (
        dash
      ) : i.pohodaExportedAt ? (
        <span className="text-slate-600">
          {i.pohodaByHand ? "By hand" : "Exported"} {pragueDate(i.pohodaExportedAt)}
        </span>
      ) : (
        <Tooltip title="Approved, and in no export to Pohoda yet: the next export takes it in, whatever its DUZP">
          <span className="font-semibold text-amber-700">{NOT_IN_POHODA}</span>
        </Tooltip>
      ),
  },
  { key: "lines", title: "Lines", text: (i) => i.lines.map((l) => l.target.ref).join(", "), render: (_, i) => <span className={REF}>{i.lines.map((l) => l.target.ref).join(", ")}</span> },
  { key: "created", title: "Entered", text: (i) => `${pragueDate(i.createdAt)}${i.createdBy ? ` · ${i.createdBy}` : ""}`, sorter: (a, b) => byText(a.createdAt, b.createdAt) },
];

interface FilterChipProps {
  label: string;
  hint: string;
  /** Null while loading; "" when it is not counted */
  count: number | "" | null;
  /** Red while it counts something */
  danger: boolean;
  on: boolean;
  onToggle: () => void;
}

const FilterChip = ({ label, hint, count, danger, on, onToggle }: FilterChipProps) => (
  <Tooltip title={hint} mouseEnterDelay={0.4}>
    <button type="button" aria-pressed={on} onClick={onToggle} className={`${CHIP} ${on ? CHIP_ON : ""}`}>
      {label}
      <span className={`font-bold tabular-nums ${danger && count ? "text-red-600" : on ? "text-indigo-700" : "text-slate-900"}`}>{count ?? "—"}</span>
    </button>
  </Tooltip>
);

// The invoices hauliers sent us, matched against their trips and partner deliveries. Status and view chips
// filter (?status= or ?view=, on the server) with the server's counts over every invoice; Enter invoice opens
// the entry dialog; a row opens the invoice.
export const TruckingHaulierInvoicesTab = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const toast = useToast();
  const status = INVOICE_STATUS_ORDER.find((s) => s === searchParams.get("status")) ?? null;
  const view = status ? null : (INVOICE_VIEWS.find((v) => v.key === searchParams.get("view"))?.key ?? null);
  const { invoices, counts, views, cap, isLoading, isError } = useHaulierInvoices({ status: status ?? undefined, view: view ?? undefined });
  const total = listTotal(invoices, view ?? "toPay");
  const { create } = useCreateHaulierInvoice();
  const [entryOpen, setEntryOpen] = useState(false);
  const [pohodaOpen, setPohodaOpen] = useState(false);
  const { user } = useAuth();

  /** One filter at a time: a status or a view; null shows every invoice. */
  const narrow = (by: "status" | "view", value: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("status");
    params.delete("view");
    if (value) params.set(by, value);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  return (
    <>
      <AppGrid<HaulierInvoice>
        subHeader={
          <>
            <div role="group" aria-label="Status filters" className="mt-3 flex flex-wrap gap-2">
              {INVOICE_STATUS_ORDER.map((s) => (
                <FilterChip
                  key={s}
                  label={INVOICE_STATUS_CHIP[s].label}
                  hint={INVOICE_STATUS_CHIP[s].hint}
                  count={counts ? counts[s] : null}
                  danger={s === "BLOCKED" || s === "NEEDS_APPROVAL"}
                  on={status === s}
                  onToggle={() => narrow("status", status === s ? null : s)}
                />
              ))}
              {INVOICE_VIEWS.map((v) => (
                <FilterChip
                  key={v.key}
                  label={v.label}
                  hint={v.hint}
                  count={v.key === "creditOwed" ? (view === v.key && !isLoading ? invoices.length : "") : views ? views[v.key] : null}
                  danger={v.key === "overdue"}
                  on={view === v.key}
                  onToggle={() => narrow("view", view === v.key ? null : v.key)}
                />
              ))}
            </div>
            {view && !isLoading && invoices.length > 0 && (
              <p className="m-0 mt-3 text-[13px] text-slate-700">
                Total of {cap ? `the newest ${invoices.length}` : invoices.length}: <b className="tabular-nums text-slate-900">{amountsText(total.sums)}</b> {total.vat}
              </p>
            )}
            {cap && (
              <div className="mt-3">
                <ListCapNotice shown={cap.listed} total={cap.total} noun="invoices" hint="older ones are not listed or searched here; the chips count every invoice" />
              </div>
            )}
          </>
        }
        searchPlaceholder="Search invoice, haulier, trip…"
        columns={COLUMNS}
        rows={invoices}
        rowKey={(i) => i.id}
        loading={isLoading}
        onRowClick={(i) => router.push(haulierInvoiceHref(i.id))}
        storageKey="trucking:haulier-invoices:v1"
        exportFilePrefix="haulier-invoices"
        resetKey={status ?? view ?? ""}
        emptyText={isLoading ? LOADING_TEXT : isError ? "The haulier invoices could not be loaded." : status || view ? "No invoices with this filter." : "No haulier invoices yet. Enter one when it arrives."}
        actions={
          <span className="flex items-center gap-2">
            {/* The approved ones to the accounts (Owl Council 3, D13): a manager. */}
            {isTruckingManager(user) && (
              <Tooltip title="The approved haulier invoices and credit notes of the DUZP days as an XML file to import in Pohoda">
                <button type="button" onClick={() => setPohodaOpen(true)} className={btnDefault}>
                  Export to Pohoda…
                </button>
              </Tooltip>
            )}
            <Tooltip title="Enter an invoice a haulier sent: tick its trips and partner deliveries, type the amounts — any difference waits for a manager">
              <button
                type="button"
                onClick={() => setEntryOpen(true)}
                className={BTN_PRIMARY}
              >
                <PlusOutlined />
                Enter invoice
              </button>
            </Tooltip>
          </span>
        }
      />
      {pohodaOpen && <PohodaExportModal onClose={() => setPohodaOpen(false)} />}
      {entryOpen && (
        <HaulierInvoiceEntryModal
          onClose={() => setEntryOpen(false)}
          onCreate={(req) =>
            create(req).then((res) => {
              toast.success(`Invoice ${res.invoice.invoiceNumber} saved — ${INVOICE_STATUS_CHIP[res.invoice.status].label}`);
              router.push(haulierInvoiceHref(res.invoice.id));
            })
          }
        />
      )}
    </>
  );
};

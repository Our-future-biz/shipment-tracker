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
import { formatDate } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useCreateHaulierInvoice, useHaulierInvoices, type HaulierInvoice, type HaulierInvoiceStatus } from "@/hooks/useTruckingMoney";
import { BTN_PRIMARY, CHIP, CHIP_ON, LINK, REF } from "@/styles/ui";
import { INVOICE_STATUS_CHIP, INVOICE_STATUS_ORDER, differenceText, haulierInvoiceHref } from "../_lib/haulierInvoices";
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
  { key: "due", title: "Due", text: (i) => formatDate(i.dueDate), sorter: (a, b) => byText(a.dueDate ?? "9999", b.dueDate ?? "9999"), render: (_, i) => formatDate(i.dueDate) || dash },
  { key: "net", title: "Net", text: (i) => formatMoney(i.totalNet, i.currency), sorter: (a, b) => a.totalNet - b.totalNet },
  { key: "gross", title: "Gross", text: (i) => formatMoney(i.totalGross, i.currency), sorter: (a, b) => a.totalGross - b.totalGross, defaultVisible: false },
  {
    key: "difference",
    title: "Difference",
    text: (i) => differenceText(i.difference, i.currency),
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

// The invoices hauliers sent us, matched against their trips and partner deliveries. Status chips
// filter (?status=, on the server) with the server's counts over every invoice; Enter invoice opens
// the entry dialog; a row opens the invoice.
export const TruckingHaulierInvoicesTab = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const toast = useToast();
  const status = INVOICE_STATUS_ORDER.find((s) => s === searchParams.get("status")) ?? null;
  const { invoices, counts, cap, isLoading, isError } = useHaulierInvoices({ status: status ?? undefined });
  const { create } = useCreateHaulierInvoice();
  const [entryOpen, setEntryOpen] = useState(false);
  const [pohodaOpen, setPohodaOpen] = useState(false);
  const { user } = useAuth();

  const handleStatus = (next: HaulierInvoiceStatus | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("status", next);
    else params.delete("status");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  return (
    <>
      <AppGrid<HaulierInvoice>
        subHeader={
          <>
            <div role="group" aria-label="Status filters" className="mt-3 flex flex-wrap gap-2">
              {INVOICE_STATUS_ORDER.map((s) => {
                const on = status === s;
                const chip = INVOICE_STATUS_CHIP[s];
                const n = counts ? counts[s] : null;
                const danger = (s === "BLOCKED" || s === "NEEDS_APPROVAL") && !!n;
                return (
                  <Tooltip key={s} title={chip.hint} mouseEnterDelay={0.4}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => handleStatus(on ? null : s)}
                      className={`${CHIP} ${on ? CHIP_ON : ""}`}
                    >
                      {chip.label}
                      <span className={`font-bold tabular-nums ${danger ? "text-red-600" : on ? "text-indigo-700" : "text-slate-900"}`}>{n ?? "—"}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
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
        resetKey={status ?? ""}
        emptyText={isLoading ? LOADING_TEXT : isError ? "The haulier invoices could not be loaded." : status ? "No invoices with this status." : "No haulier invoices yet. Enter one when it arrives."}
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

"use client";

import Link from "next/link";
import { Table } from "@/components/Table";
import type { ColumnsType } from "antd/es/table";
import { ListCapNotice } from "@/components/ListCapNotice";
import { SectionCard } from "@/components/SectionCard";
import type { interfaces } from "@/lib/api/client";
import { useHaulierInvoices } from "@/hooks/useTruckingMoney";
import { formatDate } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { TruckingStatusChip } from "@/app/trucking/_components/TruckingStatusChip";
import { INVOICE_STATUS_CHIP } from "@/app/trucking/_lib/haulierInvoices";
import { EMPTY_CELL, TABLE_PAGINATION } from "../../_lib/customerTable";
import { LINK } from "@/styles/ui";

interface CustomerHaulierInvoicesCardProps {
  customerId: string;
}

// A haulier's invoices to us as Trucking has them (entered, matched, approved, blocked),
// with the day each approved one was paid once Trucking notes it (Council Outlay 7, step 6b).
export function CustomerHaulierInvoicesCard({ customerId }: CustomerHaulierInvoicesCardProps) {
  const { invoices, cap, isLoading, isError } = useHaulierInvoices({ haulierCustomerId: customerId });

  const columns: ColumnsType<interfaces.HaulierInvoice> = [
    {
      title: "Invoice",
      dataIndex: "invoiceNumber",
      render: (v: string, r) => (
        <span className="inline-flex flex-col">
          <Link href={`/trucking/haulier-invoices/${r.id}`} className={`font-medium ${LINK}`}>
            {v || EMPTY_CELL}
          </Link>
          {/* The haulier's credit note to one of its invoices (Owl Council 3, F4 · H4). */}
          {r.creditsInvoice && <span className="text-[11px] text-violet-700">Credit note to {r.creditsInvoice.invoiceNumber}</span>}
        </span>
      ),
    },
    { title: "Status", dataIndex: "status", render: (v: interfaces.HaulierInvoiceStatus) => <TruckingStatusChip chip={INVOICE_STATUS_CHIP[v]} /> },
    { title: "Issued", dataIndex: "issueDate", render: (v: string) => formatDate(v) || EMPTY_CELL },
    { title: "Due", dataIndex: "dueDate", render: (v: string | null) => formatDate(v) || EMPTY_CELL },
    { title: "Total", dataIndex: "totalGross", align: "right", render: (v: number, r) => <span className="tabular-nums">{fmtMoney(v, r.currency)}</span> },
    {
      title: "Paid",
      key: "paid",
      render: (_, r) =>
        r.payment ? (
          // A credit note is settled: paid back, or taken off a payment.
          `${formatDate(r.payment.paidOn)}${r.kind === "CREDIT_NOTE" ? " (settled)" : ""}`
        ) : r.status !== "APPROVED" ? (
          EMPTY_CELL
        ) : r.paymentTracked ? (
          <span className="text-amber-700">Not yet</span>
        ) : (
          // Approved before payments were noted here: it may have been paid already (Council Review 5, K2).
          <span className="text-slate-400" title="Approved before payments were noted here: it may have been paid already">
            Not tracked
          </span>
        ),
    },
  ];

  return (
    <SectionCard title="Haulier invoices · Trucking" extra={<span className="hidden text-xs text-slate-400 sm:inline">Approved and not yet paid ones are in What we owe</span>}>
      {/* The oldest ones past the server's limit are not in the table: said, with how many there are. */}
      {cap && <ListCapNotice shown={cap.listed} total={cap.total} noun="haulier invoices" hint="older ones are not listed here" />}
      {isError ? (
        <span className="text-xs text-red-600">The haulier invoices could not be read.</span>
      ) : (
        <Table<interfaces.HaulierInvoice>
          size="small"
          rowKey="id"
          loading={isLoading}
          dataSource={invoices}
          columns={columns}
          pagination={TABLE_PAGINATION}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: "No invoices from this haulier yet." }}
        />
      )}
    </SectionCard>
  );
}

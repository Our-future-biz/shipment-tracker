"use client";

import Link from "next/link";
import { Alert } from "antd";
import { useInvoiceDocList } from "@/hooks/useInvoiceDocs";
import { LINK } from "@/styles/ui";
import { openInvoicesOf, openInvoicesText } from "./cancelReason";

interface OpenInvoicesNoticeProps {
  shipmentId: string;
  /** Shown while the cancel is being asked: the link opens beside it, so the typed reason stays. */
  asking?: boolean;
  className?: string;
}

/**
 * Says that a job being cancelled, or cancelled already, has invoices not credited, and leads to where they are
 * credited (Shipments faults of 28 Dec 2026, no. 24): cancelling the job leaves them, so the customer was reminded
 * of money for a cancelled job. Paid or not is not said: a paid one is credited too. Nothing for a job with none.
 */
export function OpenInvoicesNotice({ shipmentId, asking, className }: OpenInvoicesNoticeProps) {
  const { data, isError } = useInvoiceDocList(shipmentId, { readAgain: asking });
  const open = openInvoicesOf(data?.invoices ?? []);
  // Before a cancel it is said that they are not known; a cancelled job's page just shows nothing.
  if (isError && !data && asking) return <Alert type="warning" showIcon className={className} message="Whether the job has an open invoice could not be checked" />;
  if (!open.length) return null;
  return (
    <Alert
      type="warning"
      showIcon
      className={className}
      message={openInvoicesText(open)}
      description={
        <>
          Cancelling the shipment does not cancel {open.length === 1 ? "it: a credit note has" : "them: credit notes have"} to be issued.{" "}
          <Link href={`/invoicing?shipment=${encodeURIComponent(shipmentId)}&tab=documents`} target={asking ? "_blank" : undefined} className={LINK}>
            Invoices &amp; credit notes →
          </Link>
        </>
      }
    />
  );
}

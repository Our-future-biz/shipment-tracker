"use client";

import { useState } from "react";
import { Button, Checkbox, Popover, Tooltip } from "antd";
import { businessDateTime, formatDate } from "@/lib/date";

interface CostPaidCellProps {
  received: boolean;
  /** yyyy-mm-dd, "" while unpaid */
  paidOn: string;
  paidBy: string;
  paidAt: string | null;
  /** The supplier invoice on Finance → Accounts Payable the line is on; its payment is noted there (D11). */
  supplierInvoiceId?: string | null;
  /** Takes back a payment noted on the line itself, before payments were noted on Accounts Payable. */
  onTakeBack?: () => void;
}

// Paid on a buying cost. A payment is noted once, for the whole supplier invoice, on Finance → Accounts Payable
// (Council Outlay 9, D11; faults 100, 151): here it is only shown, with the day, who noted it and when (K6). A
// payment noted on the line itself before that can still be taken back; a click only opens the box, so nothing is
// taken back by an accidental one.
export function CostPaidCell({ received, paidOn, paidBy, paidAt, supplierInvoiceId, onTakeBack = () => undefined }: CostPaidCellProps) {
  const [open, setOpen] = useState(false);

  if (!received) {
    return (
      <Tooltip title="Paid once its invoice is received">
        <span>
          <Checkbox checked={false} disabled aria-label="Supplier invoice paid" />
        </span>
      </Tooltip>
    );
  }

  const who = paidOn ? [paidBy, paidAt ? businessDateTime(paidAt) : ""].filter(Boolean).join(", ") : "";

  if (supplierInvoiceId) {
    return (
      <Tooltip
        title={`${paidOn ? `Paid on ${formatDate(paidOn)}${who ? ` · ${who}` : ""}` : "Unpaid"}. Its payment is noted for the whole invoice on Finance → Accounts Payable.`}
      >
        <span>
          <Checkbox checked={!!paidOn} disabled aria-label={paidOn ? `Paid on ${formatDate(paidOn)}, noted on Accounts Payable` : "Unpaid, noted on Accounts Payable"} />
        </span>
      </Tooltip>
    );
  }
  if (!paidOn) {
    return (
      <Tooltip title="Its payment is noted for the whole invoice on Finance → Accounts Payable, once its invoice number is in">
        <span>
          <Checkbox checked={false} disabled aria-label="Supplier invoice paid" />
        </span>
      </Tooltip>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      title={`Paid on ${formatDate(paidOn)}`}
      content={
        <div className="flex w-[240px] flex-col gap-2 text-[12px] text-slate-700">
          {who && <span>Noted by {who}</span>}
          <span className="flex justify-end">
            <Button
              size="small"
              danger
              onClick={() => {
                onTakeBack();
                setOpen(false);
              }}
            >
              Take back payment
            </Button>
          </span>
        </div>
      }
    >
      <Tooltip title={open ? undefined : `Paid on ${formatDate(paidOn)}${who ? ` · ${who}` : ""}`}>
        <span>
          {/* Shows the state; the box above takes it back. */}
          <Checkbox checked aria-label={`Paid on ${formatDate(paidOn)}: take back`} onClick={(e) => e.preventDefault()} />
        </span>
      </Tooltip>
    </Popover>
  );
}

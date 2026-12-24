"use client";

import { useEffect, useRef, useState } from "react";
import { rowKey } from "@/lib/rowKey";
import { AutoComplete, Button, Input, Modal } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import type { ShipmentItem } from "@/hooks/useShipments";
import type { interfaces } from "@/lib/api/client";
import { CURRENCIES } from "@/lib/cargo";
import { normaliseAmount } from "@/lib/money";
import { tabOutOfList } from "@/lib/tabOutOfList";
import { currencyWarning, invoiceLinesToSave, invoiceTotalsByCurrency, isEmptyInvoiceLine } from "@/app/shipments/_lib/commercialInvoices";
import { HINT, LABEL_TEXT } from "@/styles/ui";

// The Invoice Number(s) / Invoice Value cells open this: the shipment's commercial
// invoices (number, value, currency), edited as a whole —
// nothing is written until Save.

type CommercialInvoiceLine = interfaces.CommercialInvoiceLine;

const COLS = "grid grid-cols-[1.4fr_1fr_1fr_32px] gap-3 items-center";

const emptyLine = (): CommercialInvoiceLine => ({ invoiceNumber: "", value: "", currency: "" });

const currencyOptions = (query: string) => {
  const q = (query ?? "").toLowerCase().trim();
  return CURRENCIES.filter((c) => c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)).map((c) => ({
    value: c.code,
    label: (
      <span>
        {c.code} <span className={HINT}>{c.name}</span>
      </span>
    ),
  }));
};

export function CommercialInvoicesModal({
  shipment,
  onClose,
  onSave,
}: {
  /** The shipment whose invoices are shown; null keeps the dialog closed. */
  shipment: ShipmentItem | null;
  onClose: () => void;
  /** Saves the invoices (empty rows already left out); the dialog closes when it resolves and
   * stays open with the rows as typed when it rejects (the caller says what went wrong).
   * `openedWith`: the invoices the dialog was opened with, so a colleague's save since is not written over. */
  onSave: (shipment: ShipmentItem, lines: CommercialInvoiceLine[], openedWith: CommercialInvoiceLine[]) => Promise<unknown>;
}) {
  const [lines, setLines] = useState<CommercialInvoiceLine[]>([]);
  const [saving, setSaving] = useState(false);
  // Why the rows were not saved: a value that is no amount.
  const [error, setError] = useState("");

  const openedWith = useRef<CommercialInvoiceLine[]>([]);
  const shipmentId = shipment?.id;
  useEffect(() => {
    if (!shipment) return;
    const saved = shipment.commercialInvoices ?? [];
    openedWith.current = saved;
    setLines(saved.length ? saved : [emptyLine()]);
    setError("");
    // Only when another shipment is opened: a refetch must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shipmentId]);

  const patch = (idx: number, p: Partial<CommercialInvoiceLine>) => {
    setError("");
    setLines((r) => r.map((l, j) => (j === idx ? { ...l, ...p } : l)));
  };
  const remove = (idx: number) => {
    setError("");
    setLines((r) => (r.length > 1 ? r.filter((_, j) => j !== idx) : [emptyLine()]));
  };
  const totals = invoiceTotalsByCurrency(lines);
  const warnings = [...new Set(lines.map(currencyWarning).filter(Boolean))];

  const save = async () => {
    if (!shipment || saving) return;
    // A value that is no amount is said, not saved as some other number.
    const toSave = invoiceLinesToSave(lines);
    if ("error" in toSave) {
      setError(toSave.error);
      return;
    }
    setSaving(true);
    try {
      await onSave(shipment, toSave.lines, openedWith.current);
      onClose();
    } catch {
      // Nothing more to do here: the dialog stays open and the caller has said what went wrong.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={!!shipment}
      title={`Invoices — ${shipment?.jobNumber ?? ""}`}
      width={640}
      centered
      destroyOnHidden
      onCancel={onClose}
      footer={
        <div className="flex items-center justify-between">
          <Button icon={<PlusOutlined />} onClick={() => setLines((r) => [...r, emptyLine()])}>
            Add row
          </Button>
          <div className="flex items-center gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" loading={saving} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      }
    >
      <div className={`${COLS} px-1 pb-1.5 ${LABEL_TEXT} border-b border-slate-200`}>
        <span className="text-center truncate">Invoice Number</span>
        <span className="text-center truncate">Value</span>
        <span className="text-center truncate">Currency</span>
        <span />
      </div>

      {lines.map((l, idx) => (
        <div key={rowKey(l)} className={`${COLS} px-1 py-1 border-b border-slate-100`}>
          <Input size="small" className="text-center" value={l.invoiceNumber} onChange={(e) => patch(idx, { invoiceNumber: e.target.value })} />
          <Input
            size="small"
            className="text-center"
            inputMode="decimal"
            placeholder="12 500"
            value={l.value}
            // After a Save refused for it: the value that is no amount.
            status={error && normaliseAmount(l.value) === null ? "error" : undefined}
            aria-label="Invoice value"
            onChange={(e) => patch(idx, { value: e.target.value })}
          />
          <AutoComplete
            size="small"
            className="w-full [&_input]:!text-center"
            value={l.currency}
            // Not "USD": in grey it looked picked, and the invoice was saved without a currency.
            placeholder="Select..."
            aria-label="Currency"
            status={currencyWarning(l) ? "warning" : undefined}
            options={currencyOptions(l.currency)}
            onKeyDown={tabOutOfList}
            onChange={(v) => patch(idx, { currency: (v ?? "").toUpperCase() })}
          />
          <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Delete row" onClick={() => remove(idx)} />
        </div>
      ))}

      {/* The values add up per currency, under the Value column. */}
      <div className={`${COLS} px-1 pt-2.5 mt-1 border-t-2 border-slate-200 text-[13px] font-semibold text-slate-900`}>
        <span className="text-center tabular-nums">
          {lines.filter((l) => !isEmptyInvoiceLine(l)).length} INVOICE{lines.filter((l) => !isEmptyInvoiceLine(l)).length === 1 ? "" : "S"}
        </span>
        <span className="col-span-2 text-center tabular-nums">{totals || "—"}</span>
        <span />
      </div>
      {warnings.length > 0 && (
        <div role="status" className="mt-2 text-[13px] text-amber-700">
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      )}
      {error && (
        <div role="alert" className="mt-2 text-[13px] font-semibold text-red-600">
          {error}
        </div>
      )}
    </Modal>
  );
}

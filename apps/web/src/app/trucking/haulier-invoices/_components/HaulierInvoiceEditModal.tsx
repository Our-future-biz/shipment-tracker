"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, DatePicker, Input, Modal } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { apiErrorMessage } from "@/lib/api";
import type { HaulierInvoice, HaulierInvoiceUpdate } from "@/hooks/useTruckingMoney";
import { HINT, REF } from "@/styles/ui";
import { differenceText, editDraft, editProblems, editRequest, grossRounding, heldForDuzp, type EditDraft } from "../../_lib/haulierInvoices";
import { TruckingField } from "../../_components/TruckingField";

interface DateInputProps {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}

const DateInput = ({ label, value, onChange }: DateInputProps) => (
  <DatePicker aria-label={label} format="DD.MM.YYYY" value={value ? dayjs(value) : null} onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : null)} className="w-full" />
);

interface HaulierInvoiceEditModalProps {
  invoice: HaulierInvoice;
  onClose: () => void;
  /** Saves the corrected invoice; rejects to keep the dialog open. */
  onSave: (req: HaulierInvoiceUpdate) => Promise<unknown>;
}

// Correct an open invoice (Test Council S6-07): a figure, a day or the account typed wrong, or a DUZP
// left out, is put right here instead of a manager's Reject and a new entry. The same trips stay on it
// (another trip: reject it and enter it again). The server runs every check of an entry again, and
// whoever saves a correction is one of those who entered the invoice: another manager approves it.
// An open credit note is corrected here too (the server saves it as a credit note again, saveCredit): it has
// no due date or bank account of its own, so neither is asked.
export const HaulierInvoiceEditModal = ({ invoice, onClose, onSave }: HaulierInvoiceEditModalProps) => {
  const credit = invoice.kind === "CREDIT_NOTE";
  const [draft, setDraft] = useState<EditDraft>(() => editDraft(invoice));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof EditDraft>(key: K, value: EditDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setLine = (id: string, patch: Partial<EditDraft["lines"][number]>) => setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.targetId === id ? { ...l, ...patch } : l)) }));
  const problems = editProblems(draft, invoice);
  const rounding = grossRounding(draft);

  const handleOk = async () => {
    if (problems.length) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(editRequest(draft, invoice));
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open title={`Correct ${credit ? "credit note " : ""}${invoice.invoiceNumber}`} okText="Save the correction" okButtonProps={{ disabled: problems.length > 0 }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden width={860}>
      <div className="flex flex-col gap-4">
        {credit ? (
          <p className={`m-0 ${HINT}`}>
            Put right what was typed wrong, from the credit note&apos;s paper. It is checked again as a new entry is. Whoever saves a correction counts as having entered it: another
            manager approves it. A changed amount never approves itself: it waits for a manager, who compares it with the copy.
          </p>
        ) : (
          <p className={`m-0 ${HINT}`}>
            Put right what was typed wrong, from the paper. The invoice is checked again as a new entry is. Whoever saves a correction counts as having entered the invoice: another manager
            approves its payment. A changed amount never approves itself: it waits for a manager, who compares it with the copy.
          </p>
        )}
        <div className="flex flex-col gap-2">
          {draft.lines.map((l) => (
            <div key={l.targetId} className="grid grid-cols-[minmax(160px,1fr)_160px_minmax(160px,2fr)] items-center gap-3">
              <span className={`${REF} font-semibold`}>{l.ref}</span>
              <DecimalInput aria-label={`${credit ? "Given back on" : "Invoiced for"} ${l.ref}`} min={0} value={l.invoiced} onChange={(v) => setLine(l.targetId, { invoiced: v ?? null })} className="w-full" />
              <Input aria-label={`Note for ${l.ref}`} size="small" placeholder="Note" value={l.note} onChange={(e) => setLine(l.targetId, { note: e.target.value })} />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <TruckingField label={credit ? "Credit note number" : "Invoice number"}>
            <Input aria-label={credit ? "Credit note number" : "Invoice number"} value={draft.invoiceNumber} onChange={(e) => set("invoiceNumber", e.target.value)} />
          </TruckingField>
          <TruckingField label="Issue date">
            <DateInput label="Issue date" value={draft.issueDate} onChange={(v) => set("issueDate", v)} />
          </TruckingField>
          <TruckingField label="Received on" hint={invoice.receivedOn ? undefined : "Not kept for this older invoice: leave empty to keep its due date"}>
            <DateInput label="Received on" value={draft.receivedOn} onChange={(v) => set("receivedOn", v)} />
          </TruckingField>
          {!credit && (
            <TruckingField label="Due date on the invoice">
              <DateInput label="Due date on the invoice" value={draft.dueDate} onChange={(v) => set("dueDate", v)} />
            </TruckingField>
          )}
          <TruckingField label="DUZP" hint={heldForDuzp(invoice) ? "Held for it: nobody can approve it until it is entered" : "Date of the taxable supply"}>
            <DateInput label="DUZP" value={draft.duzp} onChange={(v) => set("duzp", v)} />
          </TruckingField>
          <TruckingField label="Net total">
            <DecimalInput aria-label="Net total" min={0} value={draft.totalNet} onChange={(v) => set("totalNet", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="VAT">
            <DecimalInput aria-label="VAT amount" min={0} value={draft.vatAmount} onChange={(v) => set("vatAmount", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="Gross total" hint={rounding !== 0 ? `Rounded on the ${credit ? "credit note" : "invoice"} by ${differenceText(rounding, invoice.currency)}` : undefined}>
            <DecimalInput aria-label="Gross total" min={0} value={draft.totalGross} onChange={(v) => set("totalGross", v ?? null)} className="w-full" />
          </TruckingField>
          {!credit && (
            <div className="col-span-2">
              <TruckingField label="Bank account on the invoice">
                <Input aria-label="Bank account" placeholder="19-2000145399/0800 or IBAN" value={draft.bankAccount} onChange={(e) => set("bankAccount", e.target.value)} />
              </TruckingField>
            </div>
          )}
        </div>
        {error && <Alert type="error" showIcon message={`Could not save the correction: ${error}`} />}
        {problems.length > 0 && <div className={HINT}>To save: {problems.join(" · ")}</div>}
      </div>
    </Modal>
  );
};

"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, DatePicker, Input, Modal } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { apiErrorMessage } from "@/lib/api";
import { businessToday } from "@/lib/date";
import { formatFileSize } from "@/lib/files";
import type { HaulierCreditNoteRequest, HaulierInvoice } from "@/hooks/useTruckingMoney";
import { EMPTY, HINT, REF, TD, TH } from "@/styles/ui";
import { TruckingField } from "../../_components/TruckingField";
import { creditDraft, creditNoteProblems, creditNoteRequest, creditSummary, differenceText, grossRounding, type CreditDraft } from "../../_lib/haulierInvoices";
import { formatMoney } from "../../_lib/tariffs";
import { readUpload, uploadProblem } from "../../_lib/uploads";

interface HaulierCreditNoteModalProps {
  /** The approved invoice the credit note gives part of back */
  invoice: HaulierInvoice;
  /** Whether the haulier is a VAT payer as the server reads the papers (papersVatPayer): its credit note then needs the DUZP */
  vatPayer: boolean;
  onClose: () => void;
  /** Saves the credit note; rejects to keep the dialog open. */
  onCreate: (req: HaulierCreditNoteRequest) => Promise<unknown>;
}

const DateInput = ({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) => (
  <DatePicker aria-label={label} format="DD.MM.YYYY" value={value ? dayjs(value) : null} onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : null)} className="w-full" />
);

// Enter the haulier's credit note to an approved invoice (Owl Council 3, F4 · H4 · F7): what it gives back on each of the
// invoice's trips or deliveries, typed from its paper - what is owed back for claims accepted since the approval is shown
// beside each, never filled in. A credit note that gives back exactly what is owed, with its copy, is approved by itself
// and lowers the trips' real cost; anything else (a price put right) waits for a manager.
export const HaulierCreditNoteModal = ({ invoice, vatPayer, onClose, onCreate }: HaulierCreditNoteModalProps) => {
  const [draft, setDraft] = useState<CreditDraft>(() => creditDraft(invoice));
  const [receivedOn, setReceivedOn] = useState<string | null>(businessToday());
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof CreditDraft>(key: K, value: CreditDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setLine = (i: number, patch: Partial<CreditDraft["lines"][number]>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l, n) => (n === i ? { ...l, ...patch } : l)) }));
  const currency = invoice.currency;
  const fileProblem = file ? uploadProblem(file, { imagesAndPdfOnly: true }) : null;
  const problems = [...creditNoteProblems(draft, { currency, vatPayer }), ...(fileProblem ? [fileProblem] : [])];
  const summary = creditSummary(draft);
  const rounding = grossRounding(draft);

  const handleOk = async () => {
    if (problems.length) return;
    setBusy(true);
    setError(null);
    try {
      const upload = file ? await readUpload(file) : undefined;
      await onCreate(creditNoteRequest(draft, receivedOn ?? businessToday(), upload));
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={`Enter a credit note to ${invoice.invoiceNumber}`}
      okText="Save credit note"
      okButtonProps={{ disabled: problems.length > 0 }}
      confirmLoading={busy}
      onOk={handleOk}
      onCancel={onClose}
      destroyOnHidden
      width={880}
    >
      <div className="flex flex-col gap-4">
        <p className={`m-0 ${HINT}`}>
          Type what the credit note gives back on each trip or delivery from its paper. Owed back is what claims accepted in the jobs&apos; claims files
          since the approval come to: a credit note giving exactly that, with its copy, is approved by itself and lowers the trips&apos; real cost.
        </p>
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH}>Trip / leg</th>
              <th className={`${TH} !text-right`}>On the invoice</th>
              <th className={`${TH} !text-right`}>Owed back</th>
              <th className={`${TH} w-[150px]`}>Given back</th>
              <th className={TH}>Note</th>
            </tr>
          </thead>
          <tbody>
            {draft.lines.map((l, i) => (
              <tr key={`${l.target.kind}:${l.target.id}`}>
                <td className={`${TD} ${REF} font-semibold`}>{l.target.ref}</td>
                <td className={`${TD} text-right tabular-nums`}>{formatMoney(l.onInvoice, currency)}</td>
                <td className={`${TD} text-right tabular-nums`}>{l.owed ? <span className="text-amber-700">{formatMoney(l.owed, currency)}</span> : <span className={EMPTY}>—</span>}</td>
                <td className={TD}>
                  <DecimalInput aria-label={`Given back on ${l.target.ref}`} min={0} value={l.amount} onChange={(v) => setLine(i, { amount: v ?? null })} className="w-full" />
                </td>
                <td className={TD}>
                  <Input aria-label={`Note for ${l.target.ref}`} size="small" value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[13px]">
          <span>
            Owed back <b>{formatMoney(summary.owed, currency)}</b>
          </span>
          <span>
            Given back <b>{formatMoney(summary.given, currency)}</b>
          </span>
          <span className={`ml-auto ${HINT}`}>
            {summary.given === 0
              ? "Type what it gives back and the net total from the credit note"
              : summary.exact
                ? "Gives back exactly what is owed — approved by itself once saved, with its copy"
                : "Not what is owed — it will wait for a manager's approval with a reason"}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <TruckingField label="Credit note number">
            <Input aria-label="Credit note number" value={draft.invoiceNumber} onChange={(e) => set("invoiceNumber", e.target.value)} />
          </TruckingField>
          <TruckingField label="Issue date">
            <DateInput label="Issue date" value={draft.issueDate} onChange={(v) => set("issueDate", v)} />
          </TruckingField>
          <TruckingField label="Received on">
            <DateInput label="Received on" value={receivedOn} onChange={setReceivedOn} />
          </TruckingField>
          <TruckingField label="DUZP" hint={vatPayer ? "Needed: the haulier is a VAT payer" : "Date of the taxable supply"}>
            <DateInput label="DUZP" value={draft.duzp} onChange={(v) => set("duzp", v)} />
          </TruckingField>
          <TruckingField label={`Net total · ${currency}`} hint={summary.netDiffers ? "Differs from the sum of the lines" : undefined}>
            <DecimalInput aria-label="Net total" min={0} value={draft.totalNet} onChange={(v) => set("totalNet", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="VAT">
            <DecimalInput aria-label="VAT amount" min={0} value={draft.vatAmount} onChange={(v) => set("vatAmount", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="Gross total" hint={rounding !== 0 ? `Rounded on the credit note by ${differenceText(rounding, currency)}` : undefined}>
            <DecimalInput aria-label="Gross total" min={0} value={draft.totalGross} onChange={(v) => set("totalGross", v ?? null)} className="w-full" />
          </TruckingField>
          <div className="col-span-2 md:col-span-4">
            <TruckingField
              label="Credit note copy (needed for the approval)"
              hint={file ? `${file.name} · ${formatFileSize(file.size)}` : "A PDF or a photo, up to 10 MB: no credit note is approved without it"}
            >
              <input type="file" aria-label="Credit note copy" accept=".pdf,application/pdf,image/*" className="text-[13px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </TruckingField>
          </div>
        </div>

        {problems.length > 0 && (draft.invoiceNumber || summary.given > 0) && (
          <Alert
            type="info"
            showIcon
            message="Before it can be saved"
            description={
              <ul className="m-0 pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            }
          />
        )}
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
};

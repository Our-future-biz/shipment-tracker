"use client";

import { useState } from "react";
import dayjs from "dayjs";
import { Alert, DatePicker, Input, Modal, Select, Tooltip } from "antd";
import { Table } from "@/components/Table";
import { DecimalInput } from "@/components/DecimalInput";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate } from "@/lib/date";
import { formatFileSize } from "@/lib/files";
import { useHaulier, useHauliers } from "@/hooks/useTrucking";
import { useAuth } from "@/lib/auth/AuthContext";
import { bankHoldWarnings } from "../../_lib/bankHold";
import { EMPTY, HINT, REF } from "@/styles/ui";
import { HaulierOptionLabel } from "../../_components/HaulierOptionLabel";
import { useInvoiceCandidates, type HaulierInvoiceCreate, type InvoiceCandidate } from "@/hooks/useTruckingMoney";
import { normaliseBankAccount } from "../../_lib/bankAccounts";
import { CURRENCIES } from "../../_lib/hauliers";
import {
  BLIND_ENTRY,
  TARGET_KIND_LABELS,
  convertedLine,
  differenceText,
  entryHint,
  entryProblems,
  entrySummary,
  grossRounding,
  lineDifference,
  ourDueDay,
  paperWarnings,
  vatBlockers,
  ruledIdentity,
  type EntryHeader,
  type EntryLine,
} from "../../_lib/haulierInvoices";
import { formatMoney } from "../../_lib/tariffs";
import { readUpload, uploadProblem } from "../../_lib/uploads";
import { TruckingField } from "../../_components/TruckingField";

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));
const EMPTY_HEADER: EntryHeader = { invoiceNumber: "", issueDate: null, currency: "CZK", totalNet: null, vatAmount: null, totalGross: null, bankAccount: "" };

const diffClass = (d: number) => (d === 0 ? "text-emerald-700" : "font-semibold text-amber-700");

interface DateInputProps {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}

const DateInput = ({ label, value, onChange }: DateInputProps) => (
  <DatePicker aria-label={label} format="DD.MM.YYYY" value={value ? dayjs(value) : null} onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : null)} className="w-full" />
);

interface HaulierInvoiceEntryModalProps {
  onClose: () => void;
  /** Saves the invoice; rejects to keep the dialog open (the caller reports the error). */
  onCreate: (req: HaulierInvoiceCreate) => Promise<unknown>;
}

// Enter a haulier's invoice: the haulier, the trips and partner deliveries it bills (ticked from
// what is not yet on an approved invoice), the amount of each typed from the paper, the header
// (number, dates, totals, bank account) and its copy. Nothing is filled in for the user: "exact
// match" means the paper says what we expect (Owl Council 3, H2). For the pilot the entry is blind
// (Test Council S6-Q4 (b)): what we expect and the differences are shown only once it is saved.
// Our due date counts the haulier's agreed days from the day we received the invoice (D12).
export const HaulierInvoiceEntryModal = ({ onClose, onCreate }: HaulierInvoiceEntryModalProps) => {
  const { hauliers } = useHauliers();
  const { user } = useAuth();
  const [haulierId, setHaulierId] = useState<string | null>(null);
  const { targets, isLoading: candidatesLoading, isError: candidatesError } = useInvoiceCandidates(haulierId);
  const { haulier } = useHaulier(haulierId ?? "", { enabled: !!haulierId });
  const [header, setHeader] = useState<EntryHeader>(EMPTY_HEADER);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [receivedOn, setReceivedOn] = useState<string | null>(() => businessToday());
  const [duzp, setDuzp] = useState<string | null>(null);
  const [lines, setLines] = useState<EntryLine[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setH = <K extends keyof EntryHeader>(key: K, value: EntryHeader[K]) => setHeader((h) => ({ ...h, [key]: value }));
  const lineOf = (id: string) => lines.find((l) => l.target.id === id);
  const setLine = (id: string, patch: Partial<EntryLine>) => setLines((ls) => ls.map((l) => (l.target.id === id ? { ...l, ...patch } : l)));

  const handleHaulier = (id: string) => {
    setHaulierId(id);
    setLines([]);
  };
  const handleSelect = (keys: React.Key[]) => {
    const chosen = new Set(keys.map(String));
    setLines((ls) => [
      ...ls.filter((l) => chosen.has(l.target.id)),
      // A newly ticked line starts empty: its amount is typed from the paper, never taken from what we expect.
      ...targets.filter((t) => chosen.has(t.id) && !ls.some((l) => l.target.id === t.id)).map((t) => ({ target: t, invoiced: null, note: "" })),
    ]);
  };

  // Net, VAT and gross are typed from the paper too: none is worked out for the user.
  const effectiveHeader = header;
  const summary = entrySummary(lines, effectiveHeader);
  const typedAll = lines.length > 0 && lines.every((l) => l.invoiced != null) && header.totalNet != null;
  const paymentDays = haulier?.profile.paymentDays ?? null;
  const payBy = ourDueDay(receivedOn, paymentDays);
  // The bank-account hold is said before the save too, as the server will hold the invoice for it (TRC-2795).
  const warnings = [
    ...paperWarnings({ hasFile: !!file, duzp, dic: haulier?.dic ?? "", currency: header.currency, totalGross: header.totalGross }),
    ...bankHoldWarnings(haulier?.profile, user?.id, Date.now()),
  ];
  const fileProblem = file ? uploadProblem(file, { imagesAndPdfOnly: true }) : null;
  const problems = [...entryProblems(haulierId, effectiveHeader, lines), ...(fileProblem ? [fileProblem] : [])];
  // By the identity the server will read (Review 3, minor 4): the one the haulier was approved with when today's would switch the register's rules off.
  const blockers = haulier ? vatBlockers(haulier.profile, header.bankAccount, ruledIdentity({ dic: haulier.dic, country: haulier.country }, haulier.profile.vetted?.vatIdentity)) : [];

  const handleOk = async () => {
    if (!haulierId || !effectiveHeader.issueDate) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate({
        haulierCustomerId: haulierId,
        invoiceNumber: effectiveHeader.invoiceNumber.trim(),
        issueDate: effectiveHeader.issueDate,
        dueDate,
        receivedOn,
        duzp,
        currency: effectiveHeader.currency,
        totalNet: effectiveHeader.totalNet ?? 0,
        vatAmount: effectiveHeader.vatAmount ?? 0,
        totalGross: effectiveHeader.totalGross ?? 0,
        bankAccount: normaliseBankAccount(effectiveHeader.bankAccount),
        ...(file ? await readUpload(file) : {}),
        lines: lines.map((l) => ({ targetKind: l.target.kind, targetId: l.target.id, invoiced: l.invoiced ?? 0, note: l.note.trim() })),
      });
      onClose();
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const rounding = grossRounding(header);
  const allColumns = [
    { key: "kind", title: "Kind", render: (_: unknown, t: InvoiceCandidate) => TARGET_KIND_LABELS[t.kind] },
    { key: "ref", title: "Trip / leg", render: (_: unknown, t: InvoiceCandidate) => <span className={`${REF} font-semibold`}>{t.ref}</span> },
    { key: "date", title: "Date", render: (_: unknown, t: InvoiceCandidate) => formatDate(t.date) },
    { key: "expected", title: "Expected", align: "right" as const, render: (_: unknown, t: InvoiceCandidate) => formatMoney(t.expected, t.currency) },
    {
      key: "claimed",
      title: "Our claims",
      align: "right" as const,
      render: (_: unknown, t: InvoiceCandidate) => (
        <>
          {t.claimed ? <span className="text-amber-700">{formatMoney(t.claimed, t.currency)}</span> : !t.claimOpen && <span className={EMPTY}>—</span>}
          {/* Open in the job's claims file: the invoice waits until it is answered there (Owl Council 3, D15). */}
          {t.claimOpen > 0 && (
            <Tooltip title="Open in the job's claims file: an invoice with this trip waits until the claim is accepted, rejected or withdrawn there">
              <div className="text-[12px] text-red-600">Claim open: {formatMoney(t.claimOpen, t.currency)}</div>
            </Tooltip>
          )}
        </>
      ),
    },
    {
      key: "invoiced",
      title: "Invoiced",
      width: 150,
      render: (_: unknown, t: InvoiceCandidate) => {
        const line = lineOf(t.id);
        return line ? (
          <DecimalInput aria-label={`Invoiced for ${t.ref}`} min={0} value={line.invoiced} onChange={(v) => setLine(t.id, { invoiced: v ?? null })} className="w-full" />
        ) : null;
      },
    },
    {
      key: "difference",
      title: "Difference",
      align: "right" as const,
      render: (_: unknown, t: InvoiceCandidate) => {
        const line = lineOf(t.id);
        // Nothing to compare until the amount is typed from the paper.
        if (!line || line.invoiced == null) return null;
        // An EUR price on a CZK invoice: matched by the server at the ČNB rate of the DUZP.
        if (convertedLine(t, header.currency)) {
          return (
            <Tooltip title="Priced in EUR: turned into CZK at the ČNB rate of the DUZP when the invoice is saved, and matched within 1 CZK">
              <span className={HINT}>at ČNB rate</span>
            </Tooltip>
          );
        }
        const d = lineDifference(line.invoiced, t.expected);
        return <span className={diffClass(d)}>{differenceText(d, t.currency)}</span>;
      },
    },
    {
      key: "note",
      title: "Note",
      render: (_: unknown, t: InvoiceCandidate) => {
        const line = lineOf(t.id);
        return line ? <Input aria-label={`Note for ${t.ref}`} size="small" value={line.note} onChange={(e) => setLine(t.id, { note: e.target.value })} /> : null;
      },
    },
  ];
  // Blind entry (Test Council S6-Q4 (b)): what we expect and the live difference are not shown while typing.
  const columns = BLIND_ENTRY ? allColumns.filter((c) => c.key !== "expected" && c.key !== "difference") : allColumns;

  return (
    <Modal open title="Enter haulier invoice" okText="Save invoice" okButtonProps={{ disabled: problems.length > 0 }} confirmLoading={busy} onOk={handleOk} onCancel={onClose} destroyOnHidden width={1080}>
      <div className="flex flex-col gap-4">
        <TruckingField label="Haulier">
          <Select
            aria-label="Haulier"
            showSearch
            optionFilterProp="label"
            placeholder="Choose the haulier who sent the invoice"
            value={haulierId}
            // Whoever sent the invoice: by name, with the stars only to see.
            options={hauliers.map((h) => ({ value: h.customerId, label: h.ico ? `${h.companyName} · IČO ${h.ico}` : h.companyName, rating: h.rating }))}
            optionRender={(o) => <HaulierOptionLabel label={o.label} rating={o.data.rating} />}
            onChange={handleHaulier}
          />
        </TruckingField>

        {haulierId && (
          <Table<InvoiceCandidate>
            size="small"
            rowKey="id"
            loading={candidatesLoading}
            pagination={false}
            scroll={{ y: 320 }}
            dataSource={targets}
            columns={columns}
            locale={{ emptyText: candidatesError ? "The trips could not be loaded." : "No delivered trips or partner deliveries of this haulier wait for an invoice." }}
            rowSelection={{
              selectedRowKeys: lines.map((l) => l.target.id),
              onChange: handleSelect,
              getCheckboxProps: (t) => ({ disabled: t.alreadyInvoiced, "aria-label": `Bill ${t.ref}` }),
            }}
          />
        )}

        {lines.length > 0 && (
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-[13px]">
            {!BLIND_ENTRY && (
              <span>
                Expected <b>{formatMoney(summary.expected, header.currency)}</b>
              </span>
            )}
            <span>
              Invoiced <b>{formatMoney(summary.invoiced, header.currency)}</b>
            </span>
            {!BLIND_ENTRY && typedAll && !summary.converted && <span className={diffClass(summary.difference)}>Difference {differenceText(summary.difference, header.currency)}</span>}
            <span className={`ml-auto ${HINT}`}>{entryHint(summary, typedAll)}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <TruckingField label="Invoice number">
            <Input aria-label="Invoice number" value={header.invoiceNumber} onChange={(e) => setH("invoiceNumber", e.target.value)} />
          </TruckingField>
          <TruckingField label="Issue date">
            <DateInput label="Issue date" value={header.issueDate} onChange={(v) => setH("issueDate", v)} />
          </TruckingField>
          <TruckingField label="Received on" hint={payBy ? `We pay by ${formatDate(payBy)} (${paymentDays} days from receipt)` : "The day the invoice reached us"}>
            <DateInput label="Received on" value={receivedOn} onChange={setReceivedOn} />
          </TruckingField>
          <TruckingField label="Due date on the invoice" hint={dueDate && payBy && dueDate < payBy ? "Sooner than our agreed days — we pay by our due date" : undefined}>
            <DateInput label="Due date on the invoice" value={dueDate} onChange={setDueDate} />
          </TruckingField>
          <TruckingField label="DUZP" hint="Date of the taxable supply">
            <DateInput label="DUZP" value={duzp} onChange={setDuzp} />
          </TruckingField>
          <TruckingField label="Currency">
            <Select aria-label="Invoice currency" value={header.currency} options={CURRENCY_OPTIONS} onChange={(v) => setH("currency", v)} />
          </TruckingField>
          <TruckingField label="Net total" hint={summary.netDiffers ? "Differs from the sum of the lines" : undefined}>
            <DecimalInput aria-label="Net total" min={0} value={effectiveHeader.totalNet} onChange={(v) => setH("totalNet", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="VAT">
            <DecimalInput aria-label="VAT amount" min={0} value={header.vatAmount} onChange={(v) => setH("vatAmount", v ?? null)} className="w-full" />
          </TruckingField>
          <TruckingField label="Gross total" hint={rounding !== 0 ? `Rounded on the invoice by ${differenceText(rounding, header.currency)}` : undefined}>
            <DecimalInput aria-label="Gross total" min={0} value={effectiveHeader.totalGross} onChange={(v) => setH("totalGross", v ?? null)} className="w-full" />
          </TruckingField>
          <div className="col-span-2">
            <TruckingField label="Bank account on the invoice">
              <Input aria-label="Bank account" placeholder="19-2000145399/0800 or IBAN" value={header.bankAccount} onChange={(e) => setH("bankAccount", e.target.value)} />
            </TruckingField>
          </div>
          <div className="col-span-2">
            <TruckingField label="Invoice copy (needed for the payment)" hint={file ? `${file.name} · ${formatFileSize(file.size)}` : "A PDF or a photo, up to 10 MB: no payment is approved without it"}>
              <input type="file" aria-label="Invoice copy" accept=".pdf,application/pdf,image/*" className="text-[13px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </TruckingField>
          </div>
        </div>

        {warnings.length > 0 && lines.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message="It will not approve itself"
            description={
              <ul className="m-0 pl-5">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            }
          />
        )}
        {blockers.length > 0 && (
          <Alert
            type="error"
            showIcon
            message="This invoice will be blocked — nobody can approve it until this is fixed"
            description={
              <ul className="m-0 pl-5">
                {blockers.map((b) => (
                  <li key={b.problem}>
                    <b>{b.problem}.</b> {b.fix}.
                  </li>
                ))}
              </ul>
            }
          />
        )}
        {error && <Alert type="error" showIcon message={`Could not save the invoice: ${error}`} />}
        {problems.length > 0 && (haulierId || header.invoiceNumber) && <div className={HINT}>To save: {problems.join(" · ")}</div>}
      </div>
    </Modal>
  );
};

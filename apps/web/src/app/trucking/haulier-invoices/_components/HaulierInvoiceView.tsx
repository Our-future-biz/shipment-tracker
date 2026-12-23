"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, DatePicker, Input, Modal, Spin, Tooltip } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { DownloadOutlined } from "@ant-design/icons";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate, businessDateTime, businessToday } from "@/lib/date";
import { payReasonsOf } from "@/lib/payReasons";
import { useToast } from "@/lib/toast";
import { useHaulier } from "@/hooks/useTrucking";
import { fetchHaulierInvoiceFile, useHaulierInvoice, type HaulierInvoiceLine } from "@/hooks/useTruckingMoney";
import { useFilePreview } from "@/hooks/useFilePreview";
import { btnDefault, btnPrimary } from "@/components/buttons";
import { Pill } from "@/components/Pill";
import { PreviewButton } from "@/components/PreviewButton";
import { SectionCard } from "@/components/SectionCard";
import { CARD, EMPTY, HINT, ICON_BTN_GHOST, LINK, PAGE_SUBTITLE, PAGE_TITLE, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { downloadDataUrl } from "@/lib/files";
import { formatBankAccount } from "../../_lib/bankAccounts";
import { CreditSettleHint } from "./CreditSettleHint";
import { tripHref } from "../../_lib/consignments";
import { truckingFileSource } from "../../_lib/fileSource";
import { TERMS } from "../../_lib/glossary";
import {
  INVOICE_STATUS_CHIP,
  TARGET_KIND_LABELS,
  approvalBannerText,
  differenceDecisionText,
  differenceText,
  haulierInvoiceHref,
  haulierVatCardHref,
  invoiceDecisionState,
  overdueText,
  payReasonProblem,
  paymentState,
  resaveRequest,
  resaveState,
  vatBlockers,
  ruledIdentity,
  pohodaLine,
  papersVatPayer,
} from "../../_lib/haulierInvoices";
import { readUpload, uploadProblem } from "../../_lib/uploads";
import { isTruckingManager } from "../../_lib/roles";
import { formatMoney } from "../../_lib/tariffs";
import { fileDataUrl } from "../../_lib/tariffUpload";
import { TruckingStatusChip } from "../../_components/TruckingStatusChip";
import { TruckingTextModal } from "../../_components/TruckingTextModal";
import { BackLink } from "@/components/BackLink";
import { HaulierApproveModal } from "./HaulierApproveModal";
import { HaulierCreditNoteModal } from "./HaulierCreditNoteModal";
import { HaulierInvoiceEditModal } from "./HaulierInvoiceEditModal";
import { sentence } from "../../_lib/format";

const LIST_HREF = "/trucking?tab=haulierInvoices";
const Line = ({ k, v, tone = "" }: { k: string; v: ReactNode; tone?: string }) => (
  <div className="flex items-baseline gap-2 text-xs">
    <span className="shrink-0 text-slate-500">{k}</span>
    <span className={`ml-auto text-right font-semibold break-words ${v ? tone || "text-slate-900" : EMPTY}`}>{v || "—"}</span>
  </div>
);

// A button that, when it cannot be used now, says why on hover.
const GuardedButton = ({ reason, label, primary, onClick }: { reason: string | null; label: string; primary?: boolean; onClick: () => void }) => (
  <Tooltip title={reason ?? undefined}>
    <span className="inline-flex">
      <button type="button" className={primary ? btnPrimary : btnDefault} disabled={!!reason} onClick={onClick}>
        {label}
      </button>
    </span>
  </Tooltip>
);

interface HaulierInvoiceViewProps {
  invoiceId: string;
}

// One haulier invoice: its lines against what each trip or partner delivery should cost, the
// VAT-register check and — for a manager — Approve or Reject with a reason. A blocked invoice says
// why and how to fix it on the haulier page; nobody can approve it until then.
export const HaulierInvoiceView = ({ invoiceId }: HaulierInvoiceViewProps) => {
  const toast = useToast();
  const { user } = useAuth();
  const router = useRouter();
  const { invoice: inv, isLoading, error, reload, approve, reject, markPaid, markUnpaid, pohodaByHand, update, isUpdating, createCreditNote } = useHaulierInvoice(invoiceId);
  // Read for a blocked invoice (what to fix) and for an approved one (whether the haulier is now an unreliable VAT payer, K16).
  const { haulier } = useHaulier(inv?.haulierCustomerId ?? "", { enabled: inv?.status === "BLOCKED" || inv?.status === "APPROVED" });
  const [paying, setPaying] = useState(false);
  const [dialog, setDialog] = useState<"approve" | "reject" | "pay" | "unpay" | "credit" | "byHand" | "notByHand" | "edit" | null>(null);
  const [paidOn, setPaidOn] = useState<Dayjs | null>(null);
  // Why it may not be paid (Owl Council 3, D14 (a), H1): the server's refusal for the day chosen, else today's.
  const [refusedReasons, setRefusedReasons] = useState<string[] | null>(null);
  const [payReason, setPayReason] = useState("");
  const preview = useFilePreview();

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!inv) {
    return (
      <div className="p-10 text-center text-slate-500">
        {isNotFound(error) ? "Invoice not found." : `Could not load the invoice: ${sentence(apiErrorMessage(error))}`}{" "}
        <Link href={LIST_HREF} className={LINK}>
          Back to Haulier invoices
        </Link>
      </div>
    );
  }

  const decision = invoiceDecisionState(inv, isTruckingManager(user));
  const resave = resaveState(inv);
  // Saved again as it is (Owl Council 3, step 3): worked out again - it approves itself when nothing holds it.
  const handleCheckAgain = () =>
    void update(resaveRequest(inv))
      .then((res) => toast.success(res.invoice.status === "APPROVED" ? `${inv.invoiceNumber} approved — nothing holds it now` : `${inv.invoiceNumber} checked again`))
      .catch(report("Could not check the invoice again"));
  // The copy attached to an invoice entered without it: no payment is approved without it.
  const handleAttach = async (file: File | undefined) => {
    if (!file) return;
    const problem = uploadProblem(file, { imagesAndPdfOnly: true });
    if (problem) return void toast.error(problem);
    try {
      const res = await update(resaveRequest(inv, await readUpload(file)));
      toast.success(res.invoice.status === "APPROVED" ? `Copy attached — ${inv.invoiceNumber} approved` : "Copy attached");
    } catch (e) {
      report("Could not attach the copy")(e);
    }
  };
  const payment = paymentState(inv, isTruckingManager(user));
  const payReasons = refusedReasons ?? inv.payReasons;
  const fixes = haulier && inv.status === "BLOCKED" ? vatBlockers(haulier.profile, inv.bankAccount, ruledIdentity({ dic: haulier.dic, country: haulier.country }, haulier.profile.vetted?.vatIdentity)) : [];
  const check = inv.bankAccountCheck;
  const report = (what: string) => (e: unknown) => {
    toast.error(`${what}: ${apiErrorMessage(e)}`);
  };
  // TruckingTextModal stays open on a rejection, so its submits pass the error on after the toast.
  const fail = (what: string) => (e: unknown) => {
    report(what)(e);
    throw e;
  };
  const handleDownload = async () => {
    try {
      const file = await fetchHaulierInvoiceFile(inv.id);
      downloadDataUrl(fileDataUrl({ ...file, contentType: file.contentType || "application/pdf" }), file.fileName || inv.fileName || `${inv.invoiceNumber}.pdf`);
    } catch (e) {
      toast.error(`Could not download the file: ${apiErrorMessage(e)}`);
    }
  };
  // The haulier's file (a PDF or a photo) in the app's preview, so a manager reads it before deciding.
  const showFile = () => void preview.open(truckingFileSource(inv.fileName || `${inv.invoiceNumber}.pdf`, () => fetchHaulierInvoiceFile(inv.id)));
  const lines = inv.lines;
  const sum = (pick: (l: HaulierInvoiceLine) => number) => lines.reduce((acc, l) => acc + pick(l), 0);
  // A credit note gives back part of an approved invoice (Owl Council 3, F4 · H4): settled, not paid; nothing of the VAT register.
  const credit = inv.kind === "CREDIT_NOTE";

  return (
    <div className="bg-slate-50 min-h-full">
      {preview.modal}
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex min-w-[240px] flex-1 items-start gap-2">
            <div className="min-w-0">
              <BackLink href={LIST_HREF} className="mb-1">
                Haulier invoices
              </BackLink>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className={`${PAGE_TITLE} ${REF}`}>{inv.invoiceNumber}</h1>
                {credit && <Pill tone="slate">Credit note</Pill>}
                <TruckingStatusChip chip={INVOICE_STATUS_CHIP[inv.status]} />
                {inv.daysOverdue > 0 && <Pill tone="red">{overdueText(inv)}</Pill>}
              </div>
              <div className={`mt-0.5 ${PAGE_SUBTITLE}`}>
                {credit ? "Credit note" : TERMS.haulierInvoice} from{" "}
                <Link href={`/trucking/hauliers/${inv.haulierCustomerId}`} className={`${LINK} font-semibold`}>
                  {inv.haulierName}
                </Link>
                {inv.creditsInvoice && (
                  <>
                    {" "}
                    to invoice{" "}
                    <Link href={haulierInvoiceHref(inv.creditsInvoice.id)} className={`${LINK} ${REF} font-semibold`}>
                      {inv.creditsInvoice.invoiceNumber}
                    </Link>
                  </>
                )}{" "}
                · entered {businessDateTime(inv.createdAt)}
                {inv.createdBy ? ` by ${inv.createdBy}` : ""}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {inv.fileName && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <button type="button" className={`${LINK} bg-transparent border-0 p-0 cursor-pointer text-left text-[13px] font-semibold break-all`} onClick={showFile}>
                  {inv.fileName}
                </button>
                <PreviewButton fileName={inv.fileName} onClick={showFile} />
                <Tooltip title="Download">
                  <button type="button" className={ICON_BTN_GHOST} aria-label={`Download ${inv.fileName}`} onClick={handleDownload}>
                    <DownloadOutlined aria-hidden />
                  </button>
                </Tooltip>
              </span>
            )}
            {!inv.fileName && !resave && (
              <label className={`${btnDefault} cursor-pointer`}>
                {isUpdating ? "Attaching…" : "Attach copy…"}
                <input
                  type="file"
                  aria-label="Attach the copy of the invoice"
                  accept=".pdf,application/pdf,image/*"
                  className="sr-only"
                  disabled={isUpdating}
                  onChange={(e) => {
                    void handleAttach(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            {/* A typing error on an open invoice or credit note is corrected here, not by a manager's Reject and a new entry (Test
                Council S6-07); the server saves a credit note again as one. */}
            {!resave && (
              <Tooltip title={credit ? "Correct a figure, a day or the DUZP typed wrong. It is checked again as a new entry is" : "Correct a figure, a day, the DUZP or the bank account typed wrong. It is checked again as a new entry is"}>
                <button type="button" className={btnDefault} disabled={isUpdating} onClick={() => setDialog("edit")}>
                  Edit…
                </button>
              </Tooltip>
            )}
            {!resave && inv.status !== "DRAFT" && (
              <Tooltip title="Work the invoice out again now — after a POD was checked or a hold cleared, it approves itself when nothing holds it">
                <button type="button" className={btnDefault} disabled={isUpdating} onClick={handleCheckAgain}>
                  Check again
                </button>
              </Tooltip>
            )}
            <GuardedButton reason={decision.reject} label="Reject…" onClick={() => setDialog("reject")} />
            <GuardedButton reason={decision.approve} label="Approve…" primary onClick={() => setDialog("approve")} />
            {/* The haulier's credit note to this approved invoice: a claim accepted since, or a price put right (Owl Council 3, F4 · H4). */}
            {inv.status === "APPROVED" && !credit && (
              <button type="button" className={btnDefault} onClick={() => setDialog("credit")}>
                Enter credit note…
              </button>
            )}
            {/* An approved document the export leaves out is booked in Pohoda by hand: a manager says so here (Review 3 R3A-3). */}
            {inv.status === "APPROVED" && isTruckingManager(user) && !inv.pohodaExportedAt && (
              <Tooltip title="For a document the export to Pohoda left out and the accountant entered there by hand: it then leaves the month-end accrual, and no later export takes it in">
                <button type="button" className={btnDefault} onClick={() => setDialog("byHand")}>
                  Entered in Pohoda by hand…
                </button>
              </Tooltip>
            )}
            {inv.status === "APPROVED" && isTruckingManager(user) && inv.pohodaByHand && (
              <button type="button" className={btnDefault} onClick={() => setDialog("notByHand")}>
                Not entered in Pohoda…
              </button>
            )}
            {inv.status === "APPROVED" &&
              (inv.payment ? (
                <GuardedButton reason={payment.unpay} label={credit ? "Take back settlement…" : "Take back payment…"} onClick={() => setDialog("unpay")} />
              ) : (
                <GuardedButton
                  reason={payment.pay}
                  label={credit ? "Mark settled…" : "Mark paid…"}
                  primary
                  onClick={() => {
                    setPaidOn(dayjs(businessToday()));
                    setRefusedReasons(null);
                    setPayReason("");
                    setDialog("pay");
                  }}
                />
              ))}
          </div>
        </div>

        {inv.status === "BLOCKED" && (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            message="Blocked — nobody can approve this invoice until it is fixed (joint VAT liability)"
            description={
              <div className="flex flex-col gap-1.5">
                <ul className="m-0 pl-5">
                  {inv.blockReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                {fixes.length > 0 && (
                  <div>
                    <b>How to fix:</b>
                    <ul className="m-0 pl-5">
                      {fixes.map((f) => (
                        <li key={f.problem}>{f.fix}.</li>
                      ))}
                    </ul>
                  </div>
                )}
                <Link href={haulierVatCardHref(inv.haulierCustomerId)} className={`${LINK} font-semibold`}>
                  Open {inv.haulierName}&apos;s VAT register card
                </Link>
              </div>
            }
          />
        )}
        {inv.status === "NEEDS_APPROVAL" && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message={approvalBannerText(inv)}
            description={
              inv.holdReasons.length ? (
                <ul className="m-0 pl-5">
                  {inv.holdReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : undefined
            }
          />
        )}
        {inv.approval && (
          <Alert
            className="mt-3"
            type="success"
            showIcon
            message={`Approved by ${inv.approval.byName} on ${businessDateTime(inv.approval.at)}${inv.approval.reason ? `: “${inv.approval.reason}”` : ""}${inv.differenceDecision ? ` — ${differenceDecisionText(inv.differenceDecision, formatMoney)}` : ""}${inv.pohodaExportedAt ? ` · ${pohodaLine(inv, businessDateTime(inv.pohodaExportedAt))}` : ""}`}
          />
        )}
        {inv.status === "APPROVED" && !inv.payment && inv.payReasons.length > 0 && (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            message="Do not pay yet"
            description={
              <div className="flex flex-col gap-1.5">
                <ul className="m-0 pl-5">
                  {inv.payReasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <Link href={haulierVatCardHref(inv.haulierCustomerId)} className={`${LINK} font-semibold`}>
                  Open {inv.haulierName}&apos;s VAT register card
                </Link>
              </div>
            }
          />
        )}
        {/* Claims accepted after the approval: owed back on a credit note (Owl Council 3, D15). */}
        {inv.creditOwed.length > 0 && (
          <Alert
            className="mt-3"
            type="warning"
            showIcon
            message="A credit is owed back"
            description={
              <div className="flex flex-col gap-1.5">
                <ul className="m-0 pl-5">
                  {inv.creditOwed.map((c) => (
                    <li key={c.ref}>
                      {formatMoney(c.amount, c.currency)} for {c.ref}: a claim accepted in the job&apos;s claims file after this invoice was approved
                    </li>
                  ))}
                </ul>
                <span>Ask the haulier for its credit note and enter it here, or pay the invoice less it.</span>
                <span>
                  <button type="button" className={btnDefault} onClick={() => setDialog("credit")}>
                    Enter credit note…
                  </button>
                </span>
              </div>
            }
          />
        )}
        {inv.rejection && (
          <Alert
            className="mt-3"
            type="error"
            showIcon
            message={`Rejected by ${inv.rejection.byName} on ${businessDateTime(inv.rejection.at)}${inv.rejection.reason ? `: “${inv.rejection.reason}”` : ""}`}
          />
        )}
        {inv.payment && (
          <Alert
            className="mt-3"
            type="success"
            showIcon
            message={`${credit ? "Settled" : "Paid"} on ${formatDate(inv.payment.paidOn)}${inv.payment.byName ? `, noted by ${inv.payment.byName}` : ""}${inv.payment.at ? ` on ${businessDateTime(inv.payment.at)}` : ""}${inv.payment.bank ? ` · ${inv.payment.bank}` : ""}`}
            description={inv.payment.reason ? `${credit ? "Settled" : "Paid"} all the same: “${inv.payment.reason}”` : undefined}
          />
        )}

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
          <SectionCard title="Dates" dense bodyClassName="px-4 py-3 flex flex-col gap-0.5">
            <Line k="Issued" v={formatDate(inv.issueDate)} />
            {inv.receivedOn && <Line k="Received" v={formatDate(inv.receivedOn)} />}
            {!credit && <Line k="Due (ours)" v={[formatDate(inv.dueDate), overdueText(inv)].filter(Boolean).join(" · ")} tone={inv.daysOverdue > 0 ? "text-red-600" : undefined} />}
            {!credit && inv.statedDueDate && inv.statedDueDate !== inv.dueDate && <Line k="Due on the invoice" v={formatDate(inv.statedDueDate)} />}
            <Line k="DUZP" v={formatDate(inv.duzp)} />
            {inv.dueDateNote && <div className="mt-1 text-[12px] text-amber-700">{inv.dueDateNote}</div>}
          </SectionCard>
          <SectionCard title={`Totals · ${inv.currency}`} dense bodyClassName="px-4 py-3 flex flex-col gap-0.5">
            <Line k="Net" v={formatMoney(inv.totalNet, inv.currency)} />
            <Line k="VAT" v={formatMoney(inv.vatAmount, inv.currency)} />
            <Line k="Gross" v={formatMoney(inv.totalGross, inv.currency)} />
            <Line k="Difference" v={differenceText(inv.difference, inv.currency)} tone={inv.difference ? "text-amber-700" : "text-emerald-700"} />
          </SectionCard>
          {credit ? (
            // Nothing is paid on a credit note: what matters is the invoice it gives back on.
            <SectionCard title="Gives back on" dense bodyClassName="px-4 py-3 flex flex-col gap-0.5">
              {inv.creditsInvoice && (
                <Line
                  k="Invoice"
                  v={
                    <Link href={haulierInvoiceHref(inv.creditsInvoice.id)} className={`${LINK} ${REF}`}>
                      {inv.creditsInvoice.invoiceNumber}
                    </Link>
                  }
                />
              )}
              <div className={`mt-1 ${HINT}`}>Approved, it lowers the real cost of these trips on their jobs. Settled when the haulier pays it back or it is taken off a payment.</div>
            </SectionCard>
          ) : (
            <SectionCard title={TERMS.vatBankAccountCheck} dense bodyClassName="px-4 py-3 flex flex-col gap-0.5">
              <Line k="Account" v={<span className={REF}>{formatBankAccount(inv.bankAccount)}</span>} />
              <Line
                k="Published"
                v={check.published == null ? "Not checked" : check.published ? "Yes" : "No"}
                tone={check.published === false ? "text-red-600" : check.published ? "text-emerald-700" : "text-amber-700"}
              />
              <Line k="Checked" v={formatDate(check.checkedAt)} />
              {check.note && <Line k="Note" v={check.note} />}
            </SectionCard>
          )}
        </div>
        {/* The credit notes given against this invoice (Owl Council 3, F4 · H4). */}
        {inv.creditNotes.length > 0 && (
          <div className="mt-3">
            <SectionCard title="Credit notes" dense bodyClassName="px-4 py-3 flex flex-col gap-1">
              {inv.creditNotes.map((n) => (
                <div key={n.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                  <Link href={haulierInvoiceHref(n.id)} className={`${LINK} ${REF} font-semibold`}>
                    {n.invoiceNumber}
                  </Link>
                  <TruckingStatusChip chip={INVOICE_STATUS_CHIP[n.status]} />
                  <span className="ml-auto tabular-nums">{formatMoney(n.totalNet, n.currency)} given back</span>
                </div>
              ))}
            </SectionCard>
          </div>
        )}
      </div>

      <div className="p-6">
        <section className={`${CARD} overflow-x-auto`}>
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH}>Kind</th>
                <th className={TH}>Trip / leg</th>
                <th className={`${TH} !text-right`}>{credit ? "Owed back" : "Expected"}</th>
                <th className={`${TH} !text-right`}>{credit ? "" : "Our claims"}</th>
                <th className={`${TH} !text-right`}>{credit ? "Given back" : "Invoiced"}</th>
                <th className={`${TH} !text-right`}>Difference</th>
                <th className={TH}>Note</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l) => (
                <tr key={l.id}>
                  <td className={`${TD} !align-top`}>{TARGET_KIND_LABELS[l.target.kind]}</td>
                  <td className={`${TD} !align-top ${REF} font-semibold`}>
                    {l.target.kind === "TRIP" ? (
                      <Link href={tripHref(l.target.id)} className={LINK}>
                        {l.target.ref}
                      </Link>
                    ) : (
                      l.target.ref
                    )}
                  </td>
                  <td className={`${TD} !align-top text-right tabular-nums`}>
                    {formatMoney(l.expected, l.currency)}
                    {/* Priced in EUR, turned into CZK at the ČNB rate of the DUZP (Owl Council 3, F7). */}
                    {l.price && (
                      <div className={`${HINT} whitespace-nowrap`} title="The price in EUR, at the ČNB rate of the DUZP; matched within 1 CZK of rounding">
                        {formatMoney(l.price.expected, l.price.currency)} × {l.price.rate}
                      </div>
                    )}
                  </td>
                  <td className={`${TD} !align-top text-right tabular-nums !text-amber-700`}>{l.claimed ? formatMoney(l.claimed, l.currency) : ""}</td>
                  <td className={`${TD} !align-top text-right tabular-nums`}>{formatMoney(l.invoiced, l.currency)}</td>
                  <td className={`${TD} !align-top text-right tabular-nums ${l.difference ? "font-semibold !text-amber-700" : "!text-emerald-700"}`}>{differenceText(l.difference, l.currency)}</td>
                  <td className={`${TD} !align-top`}>{l.note}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className={TD_TOTAL} colSpan={2}>
                  Total
                </td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{formatMoney(sum((l) => l.expected), inv.currency)}</td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{formatMoney(sum((l) => l.claimed), inv.currency)}</td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{formatMoney(sum((l) => l.invoiced), inv.currency)}</td>
                <td className={`${TD_TOTAL} text-right tabular-nums`}>{differenceText(sum((l) => l.difference), inv.currency)}</td>
                <td className={TD_TOTAL} />
              </tr>
            </tfoot>
          </table>
        </section>
        <p className={`mt-2 mb-0 ${HINT}`}>
          {credit
            ? "Owed back = the claims accepted in the jobs' claims files since the invoice was approved. A credit note giving exactly that is approved by itself; approved, it lowers the trips' real cost on their jobs."
            : `Expected = the trip's or partner delivery's buy price minus our claims against the haulier accepted in the jobs' claims files. Only an ${TERMS.exactMatch.toLowerCase()} of every line and the net total is approved by itself; on approval the real cost goes to the jobs.`}
        </p>
      </div>

      {dialog === "approve" && (
        <HaulierApproveModal
          invoice={inv}
          onClose={() => setDialog(null)}
          // With the holds this page shows (Review 3 R3A-1): refused when the POD or an exception changed since it was
          // opened - the page is then read again, so the manager sees what holds the invoice now.
          onApprove={(req) =>
            approve({ ...req, seenHoldReasons: inv.holdReasons }).then(
              () => toast.success(`${inv.invoiceNumber} approved`),
              (e: unknown) => {
                void reload();
                throw e;
              },
            )
          }
        />
      )}
      {dialog === "edit" && (
        <HaulierInvoiceEditModal
          invoice={inv}
          onClose={() => setDialog(null)}
          onSave={async (req) => {
            const res = await update(req);
            toast.success(res.invoice.status === "APPROVED" ? `${inv.invoiceNumber} corrected and approved — nothing holds it now` : `${inv.invoiceNumber} corrected`);
          }}
        />
      )}
      {dialog === "credit" && (
        <HaulierCreditNoteModal
          invoice={inv}
          // The haulier is read for an approved invoice (above); not read, it counts as a VAT payer, as on the server.
          vatPayer={papersVatPayer(haulier)}
          onClose={() => setDialog(null)}
          onCreate={async (req) => {
            const res = await createCreditNote(req);
            toast.success(res.invoice.status === "APPROVED" ? `Credit note ${res.invoice.invoiceNumber} approved — the trips' real cost is lowered` : `Credit note ${res.invoice.invoiceNumber} saved`);
            router.push(haulierInvoiceHref(res.invoice.id));
          }}
        />
      )}
      {dialog === "pay" && (
        <Modal
          open
          title={credit ? `Mark ${inv.invoiceNumber} settled` : `Mark ${inv.invoiceNumber} paid`}
          okText={credit ? "Mark settled" : payReasons.length ? "Note the payment anyway" : "Mark paid"}
          okButtonProps={{ disabled: !paidOn || !!payReasonProblem(payReasons, payReason), danger: payReasons.length > 0 }}
          onCancel={() => setDialog(null)}
          // Sent once: a second click while it saves does nothing (m11).
          confirmLoading={paying}
          onOk={() => {
            if (paying) return;
            setPaying(true);
            markPaid({ paidOn: paidOn!.format("YYYY-MM-DD"), ...(payReasons.length ? { reason: payReason.trim() } : {}) })
              .then(() => {
                setDialog(null);
                toast.success(`${inv.invoiceNumber} noted as ${credit ? "settled" : "paid"}`);
              })
              // The dialog stays open by itself: only the toast, nothing thrown into an unhandled rejection.
              // Refused for the day chosen: its reasons are shown and a reason asked.
              .catch((e: unknown) => {
                const reasons = payReasonsOf(e);
                if (reasons) setRefusedReasons(reasons);
                report("Could not note the payment")(e);
              })
              .finally(() => setPaying(false));
          }}
        >
          {payReasons.length > 0 && (
            <Alert
              type="error"
              showIcon
              className="mb-3"
              message="Not to be paid yet"
              description={
                <div className="flex flex-col gap-2">
                  <ul className="m-0 pl-5">
                    {payReasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <span>If it was paid already, note it with the reason: the invoice&apos;s history keeps it.</span>
                  <Input.TextArea
                    aria-label="Why it was paid all the same"
                    rows={2}
                    maxLength={500}
                    placeholder="Why it was paid all the same (required)"
                    value={payReason}
                    onChange={(e) => setPayReason(e.target.value)}
                  />
                </div>
              }
            />
          )}
          {haulier?.profile.vatUnreliable && (
            // The payment is made outside this system, so it is not refused; paying an unreliable VAT payer
            // can make us liable for its VAT (ručení za DPH, K16).
            <Alert
              type="error"
              showIcon
              className="mb-3"
              message={`${inv.haulierName} is now an unreliable VAT payer`}
              description="Paying it can make us liable for its VAT. Check the VAT register again before you note this payment."
            />
          )}
          <p className="mt-0 text-[13px] text-slate-600">
            {credit
              ? `${formatMoney(inv.totalGross, inv.currency)} given back by ${inv.haulierName}: the day it was paid back, or taken off a payment to the haulier. Your name and the time are kept.`
              : `${formatMoney(inv.totalGross, inv.currency)} to ${inv.haulierName} — the day the payment went. Your name and the time are kept. A payment is also read back from the bank: Finance → Accounts Receivable → Bank statements.`}
          </p>
          {credit && inv.creditsInvoice && <CreditSettleHint invoice={inv.creditsInvoice} />}
          <DatePicker
            aria-label="Paid on"
            format="DD.MM.YYYY"
            value={paidOn}
            onChange={(d) => {
              setPaidOn(d);
              // Worked out again by the server for the new day.
              setRefusedReasons(null);
            }}
            disabledDate={(d) => d.isAfter(dayjs(businessToday()), "day")}
            allowClear={false}
          />
        </Modal>
      )}
      {dialog === "unpay" && (
        <TruckingTextModal
          title={`Take back the ${credit ? "settlement" : "payment"} of ${inv.invoiceNumber}`}
          hint={credit ? "For a settlement noted by mistake. The credit note stays approved; the reason is kept." : "For a payment noted by mistake. The invoice stays approved; the reason is kept."}
          placeholder="Reason (required)"
          okText="Take it back"
          danger
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            markUnpaid(reason)
              .then(() => toast.success(`${inv.invoiceNumber}: ${credit ? "settlement" : "payment"} taken back`))
              .catch(fail(`Could not take the ${credit ? "settlement" : "payment"} back`))
          }
        />
      )}
      {(dialog === "byHand" || dialog === "notByHand") && (
        <TruckingTextModal
          title={dialog === "byHand" ? `${inv.invoiceNumber}: entered in Pohoda by hand` : `${inv.invoiceNumber}: not entered in Pohoda`}
          hint={
            dialog === "byHand"
              ? "For a document the export left out and the accountant entered in Pohoda by hand. It leaves the month-end accrual and no later export takes it in. Your name and the reason are kept."
              : "Takes the “entered by hand” mark back: the document is in no export again, and the next export takes it in."
          }
          placeholder={dialog === "byHand" ? "Reason (required), e.g. Pohoda's document number" : "Reason (required)"}
          okText={dialog === "byHand" ? "Mark as entered" : "Take the mark back"}
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            pohodaByHand({ entered: dialog === "byHand", reason })
              .then(() => toast.success(dialog === "byHand" ? `${inv.invoiceNumber} marked as entered in Pohoda by hand` : `${inv.invoiceNumber}: mark taken back`))
              .catch(fail("Could not save the mark"))
          }
        />
      )}
      {dialog === "reject" && (
        <TruckingTextModal
          title={`Reject ${inv.invoiceNumber}`}
          hint="The invoice is rejected and its trips and partner deliveries can go on a corrected invoice. Tell the haulier yourself; the reason is kept."
          placeholder="Reason (required)"
          okText="Reject invoice"
          danger
          onClose={() => setDialog(null)}
          onSubmit={(reason) =>
            reject(reason)
              .then(() => toast.success(`${inv.invoiceNumber} rejected`))
              .catch(fail("Could not reject the invoice"))
          }
        />
      )}
    </div>
  );
};

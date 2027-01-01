"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Alert, Drawer, Spin, Tooltip } from "antd";
import { FileTextOutlined } from "@ant-design/icons";
import { Fact, Section } from "@/components/finance/DrawerParts";
import { StaleNotice } from "@/components/finance/StaleNotice";
import { Pill } from "@/components/Pill";
import { apiErrorMessage, apiFileUrl, isNotFound } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { businessDateTime, formatDate } from "@/lib/date";
import { LEAVE_TEXT } from "@/lib/confirmLeave";
import { staleSince } from "@/lib/staleSince";
import { chargeLabel } from "@/lib/chargeCodes";
import { amountsText } from "@/lib/amounts";
import { formatAmount } from "@/lib/money";
import { useFilePreview } from "@/hooks/useFilePreview";
import { useEscapeCloses } from "@/hooks/useEscapeCloses";
import { guardForms } from "@/hooks/useUnsavedGuard";
import { useSupplierInvoice, useSupplierInvoiceSeen } from "@/hooks/useSupplierInvoices";
import { BTN, EMPTY, HINT, LINK, MODAL_TITLE, REF, TD, TH } from "@/styles/ui";
import { MarkPills } from "./MarkPills";
import { PayableActions } from "./PayableActions";
import { PayableLines } from "./PayableLines";
import { RaiseClaim } from "./RaiseClaim";
import { DETAIL_LABELS } from "../_lib/detailsForm";
import {
  currencyMismatch,
  EVENT_LABELS,
  lineChangeText,
  SOURCE_LABELS,
  supplierGoneText,
  TOTALS_SOURCE_LABELS,
  payableHint,
  unreadText,
  statusChip,
  totalVsLines,
  totalsSource,
  type PayableInvoice,
  notCollectedWords,
} from "../_lib/payables";

// One supplier invoice on a row click (or ?invoice=<id> from Costs Breakdown and the bell): its facts, lines,
// document, claims and history, and what a manager may do to it. Amounts are not edited here (D1). A claim on
// it can be raised here (build step 5, D15).

const none = <span className={EMPTY}>—</span>;
const dayOrNone = (v: string | null) => (v ? <span className="tabular-nums">{formatDate(v)}</span> : none);

/** The read document's file as the invoice's detail carries it (the server asks the shipment that keeps it). */
interface DocumentFileState {
  file: interfaces.PayableDocumentFile | null;
  gone: boolean;
  /** A fresh link, for a preview whose link has expired (links last an hour); null when the file is gone. */
  freshUrl: () => Promise<string | null>;
  /** Reads the invoice again, for a document that could not be looked up */
  retry: () => void;
  retrying: boolean;
}

/** The read document, kept as an attachment of a shipment (D18), opened in the app's preview. */
function DocumentLink({ document, state }: { document: NonNullable<PayableInvoice["document"]>; state: DocumentFileState }) {
  const preview = useFilePreview();
  const { file } = state;
  if (state.gone) return <span className={HINT}>{document.name || "The document"} is no longer among the shipment&apos;s documents.</span>;
  if (!file) {
    return (
      <span className={HINT}>
        {document.name || "The document"} could not be looked up just now.{" "}
        <button type="button" onClick={state.retry} disabled={state.retrying} className={LINK}>
          {state.retrying ? "Trying again…" : "Try again"}
        </button>
      </span>
    );
  }
  const source = { fileName: file.fileName || document.name, contentUrl: file.contentUrl, fileType: file.fileType, refreshUrl: state.freshUrl };
  return (
    <>
      {/* The app's preview, its link renewed when it has expired; a middle-click opens the file from the API. */}
      <a href={apiFileUrl(file.contentUrl)} onClick={preview.previewOnClick(source)} className={`inline-flex items-center gap-1.5 font-medium ${LINK}`}>
        <FileTextOutlined />
        {file.fileName || document.name}
      </a>
      {preview.modal}
    </>
  );
}

/** Where the invoice's own total and its job lines say different things, with both figures (its marks name the rest). */
function Warnings({ invoice }: { invoice: PayableInvoice }) {
  if (invoice.status === "refused") return null;
  const mismatch = totalVsLines(invoice);
  const currencies = currencyMismatch(invoice);
  return (
    <>
      {currencies && (
        <Alert
          className="col-span-2"
          type="warning"
          showIcon
          message={`The invoice is in ${currencies.currency}, its job lines in another currency (${amountsText(currencies.lines)})`}
          description="The two can't be compared: check the currency in Edit details… and on the job's buying lines. The amount to pay says which of them it is."
        />
      )}
      {mismatch && (
        <Alert
          className="col-span-2"
          type="warning"
          showIcon
          message={`The invoice's total without VAT (${formatAmount(mismatch.total, mismatch.currency)}) is not what its job lines bill (${amountsText(mismatch.lines)})`}
          description="Check the real cost on the job's buying lines: the jobs bear what their lines bill. The amount to pay is the invoice's total with VAT, once it is known and not below what they bill."
        />
      )}
    </>
  );
}

function Facts({ invoice, events, documentFile, factsRead }: { invoice: PayableInvoice; events: interfaces.PayableEventItem[]; documentFile: DocumentFileState; factsRead: boolean }) {
  // A company since deleted has no page to open.
  const linkedId = invoice.supplierGone ? null : (invoice.supplierCustomerId ?? invoice.haulierId);
  // The totals are labelled by where they came from: typed in "Edit details…" is not "as read" (User Council).
  const totals = totalsSource(invoice, events);
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-3">
      <Fact label="Supplier">
        {linkedId ? (
          <Link href={`/customers/${encodeURIComponent(linkedId)}`} className={`font-medium ${LINK}`}>
            {invoice.supplier}
          </Link>
        ) : (
          <span className="font-medium text-slate-900">{invoice.supplier || "—"}</span>
        )}
        {invoice.supplierGone && <div className="text-[12px] text-amber-700">{supplierGoneText(invoice)}</div>}
        {invoice.vendor && invoice.vendor !== invoice.supplier && <div className={HINT}>Written on the lines: {invoice.vendor}</div>}
      </Fact>
      <Fact label="Invoice number">
        <span className={`${REF} font-semibold text-slate-900`}>{invoice.invoiceNumber || "—"}</span>
        {invoice.kind === "credit_note" && (
          <Pill tone="slate" className="ml-1.5">
            Credit note
          </Pill>
        )}
      </Fact>
      <Fact label="Issue date">{dayOrNone(invoice.issueDate)}</Fact>
      <Fact label="Due">
        {invoice.due ? (
          <>
            <span className="tabular-nums">{formatDate(invoice.due)}</span>
            <span className="text-slate-500"> · {invoice.dueSource === "invoice" ? "from the invoice" : "from the supplier's payment terms"}</span>
          </>
        ) : invoice.kind === "credit_note" ? (
          <span className="text-slate-500">A credit note is not due</span>
        ) : !factsRead ? (
          <span className="text-slate-500">Not known just now: the supplier&apos;s payment terms could not be read</span>
        ) : (
          none
        )}
      </Fact>
      <Fact label="Booked on">
        <span className="tabular-nums">{formatDate(invoice.bookedOn)}</span>
        {invoice.enteredBy && <span className="text-slate-500"> · by {invoice.enteredBy}</span>}
        <div className={HINT}>{SOURCE_LABELS[invoice.source] ?? invoice.source}</div>
      </Fact>
      <Fact label={invoice.status === "refused" ? "Amount refused" : invoice.kind === "credit_note" ? "Amount credited" : "Amount to pay"}>
        <span className="font-semibold text-slate-900 tabular-nums">{amountsText(invoice.payable)}</span>
        <div className={HINT}>{payableHint(invoice)}</div>
      </Fact>
      <Fact label="Amount on the jobs">
        <span className="font-semibold text-slate-900 tabular-nums">{amountsText(invoice.amounts)}</span>
        <div className={HINT}>Without VAT, per currency</div>
      </Fact>
      <Fact label="Invoice totals">
        {totals !== "none" ? (
          <>
            <span className="tabular-nums">
              {invoice.totalNet !== null ? `${formatAmount(Number(invoice.totalNet), invoice.currency)} without VAT` : "—"}
              {invoice.vatAmount !== null && ` · VAT ${formatAmount(Number(invoice.vatAmount), invoice.currency)}`}
              {invoice.totalGross !== null && ` · ${formatAmount(Number(invoice.totalGross), invoice.currency)} with VAT`}
            </span>
            <div className={HINT}>{TOTALS_SOURCE_LABELS[totals]}</div>
          </>
        ) : (
          <span className="text-slate-500">Not read nor typed in</span>
        )}
      </Fact>
      <Warnings invoice={invoice} />
      <Fact label="Paid">
        {invoice.paidOn ? (
          <>
            <span className="tabular-nums">{formatDate(invoice.paidOn)}</span>
            {invoice.paidBy && <span className="text-slate-500"> · noted by {invoice.paidBy}</span>}
          </>
        ) : (
          none
        )}
      </Fact>
      {invoice.decidedAt && (
        <Fact label={invoice.status === "refused" ? "Refused" : "Approved"}>
          <span className="tabular-nums">{businessDateTime(invoice.decidedAt)}</span>
          {invoice.decidedBy && <span className="text-slate-500"> · {invoice.decidedBy}</span>}
          {invoice.selfDecision && <span className="text-slate-500"> · self-approval</span>}
          {invoice.decisionReason && <div className="whitespace-pre-wrap text-slate-700">“{invoice.decisionReason}”</div>}
        </Fact>
      )}
      {invoice.document && (
        <Fact label="Document">
          <DocumentLink document={invoice.document} state={documentFile} />
        </Fact>
      )}
    </div>
  );
}

const CLAIM_TONE: Record<string, "red" | "green" | "slate"> = { open: "red", accepted: "green", rejected: "slate", withdrawn: "slate" };

function Claims({ claims, read }: { claims: interfaces.PayableClaimItem[]; read: boolean }) {
  // Not read is not "none": a claim may hold the payment.
  if (!read) return <div className="text-[13px] text-amber-700">The claims could not be read just now: whether one holds this invoice is not known.</div>;
  if (!claims.length) return <div className={HINT}>No cost claim on this invoice.</div>;
  return (
    <ul className="m-0 p-0 list-none flex flex-col gap-2">
      {claims.map((c) => (
        <li key={c.id} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={CLAIM_TONE[c.status] ?? "slate"}>{c.status ? c.status[0]!.toUpperCase() + c.status.slice(1) : "—"}</Pill>
            <span className="font-semibold tabular-nums text-slate-900">
              {c.claimAmount !== null ? formatAmount(Number(c.claimAmount), c.claimCurrency) : c.amountText || "No amount"}
            </span>
            {!c.linked && (
              <Tooltip title="Typed on the job before claims were tied to an invoice: matched by the job and the invoice number">
                <span className="text-[12px] text-slate-500">matched by number</span>
              </Tooltip>
            )}
            <Link href={`/shipments/${encodeURIComponent(c.shipmentId)}?tab=claim`} className={`ml-auto text-[12px] ${LINK}`}>
              Open the claim
            </Link>
          </div>
          {c.reason && <div className="mt-1 whitespace-pre-wrap text-slate-700">{c.reason}</div>}
        </li>
      ))}
    </ul>
  );
}

const EVENT_KEY_LABELS: Record<string, string> = {
  ...DETAIL_LABELS,
  invoiceNumber: "invoice number",
  supplier: "supplier",
  document: "document",
  mergedFrom: "another record of this invoice joined to it",
};

/** What a "details changed" or "paid" event changed, in a few words. */
function eventDetail(e: interfaces.PayableEventItem): string {
  const p = e.payload ?? {};
  if (e.action === "paid" && typeof p.paidOn === "string") return `paid on ${formatDate(p.paidOn)}`;
  if (e.action === "payment_taken_back" && typeof p.paidOn === "string") return `was paid on ${formatDate(p.paidOn)}`;
  if (e.action === "details_changed") {
    if ("supplierCustomerId" in p) return "supplier linked to the Customer Database";
    const keys = Object.keys(p).filter((k) => k !== "earlierVendors").map((k) => EVENT_KEY_LABELS[k] ?? k);
    return keys.length ? keys.join(", ") : "";
  }
  if (e.action === "line_changed" && Array.isArray(p.changed)) return lineChangeText(p.changed as unknown[]);
  if (e.action === "approved" && p.selfDecision) return "self-approval";
  return "";
}

function History({ events }: { events: interfaces.PayableEventItem[] }) {
  if (!events.length) return <div className={HINT}>Nothing recorded yet.</div>;
  return (
    <ol className="m-0 p-0 list-none flex flex-col gap-2 border-l-2 border-slate-200 pl-3">
      {events.map((e) => {
        const detail = eventDetail(e);
        return (
          <li key={e.id} className="text-[13px]">
            <span className="font-semibold text-slate-900">{EVENT_LABELS[e.action] ?? e.action}</span>
            {detail && <span className="text-slate-700"> · {detail}</span>}
            <div className="text-[12px] text-slate-500 tabular-nums">
              {businessDateTime(e.at)}
              {e.by ? ` · ${e.by}` : ""}
            </div>
            {e.reason && <div className="whitespace-pre-wrap text-slate-700">“{e.reason}”</div>}
          </li>
        );
      })}
    </ol>
  );
}

function RefusedLines({ lines }: { lines: interfaces.PayableDetailResponse["refusedLines"] }) {
  if (!lines.length) return null;
  return (
    <Section title="Lines when refused">
      <div className={HINT}>Taken off the jobs on refusal and kept here for the record.</div>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th className={TH}>Charge</th>
            <th className={TH}>Description</th>
            <th className={`${TH} !text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, at) => (
            <tr key={`${l.ownerId}:${at}`}>
              <td className={TD}>{l.category ? chargeLabel(l.category) : "—"}</td>
              <td className={TD}>{l.description || "—"}</td>
              <td className={`${TD} !text-right tabular-nums whitespace-nowrap`}>{formatAmount(l.amount, l.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

/** `onMoved`: the invoice's lines joined another one, which the drawer goes on with. */
export function PayableDrawer({ id, onClose, onMoved }: { id: string | null; onClose: () => void; onMoved: (invoiceId: string) => void }) {
  const query = useSupplierInvoice(id);
  const seen = useSupplierInvoiceSeen();
  const detail = query.data;
  const invoice = detail?.invoice;
  // An older API leaves it out.
  const notCollected = detail?.notCollected ?? [];

  // Opened once is seen: the bell stops telling of it (D10). Once per invoice, not on every refetch.
  const told = useRef<string | null>(null);
  const { mutate: markSeen } = seen;
  useEffect(() => {
    if (!id || !invoice || told.current === id) return;
    told.current = id;
    markSeen([id]);
  }, [id, invoice, markSeen]);

  // A click beside the drawer or Esc never throws away a typed reason or detail unasked, nor does any other way out
  // of the page while the form holds one. One form is open at a time (PayableActions).
  const [typed] = useState(() => guardForms("payable-drawer"));
  const noteTyped = useCallback((value: boolean) => (value ? typed.add("form") : typed.delete("form")), [typed]);
  const close = () => {
    if (typed.size && !window.confirm(LEAVE_TEXT)) return;
    typed.letGo(onClose);
  };
  // Its lines joined another invoice: the drawer goes on with that one, its address written as closing writes it.
  const moved = (invoiceId: string) => typed.letGo(() => onMoved(invoiceId));

  // Gone since it was opened (its last line deleted, or joined to another invoice): said, instead of the old figures.
  const gone = query.isError && isNotFound(query.error);
  const chip = invoice && !gone ? statusChip(invoice) : null;
  useEscapeCloses(!!id, close);
  return (
    <Drawer
      open={!!id}
      keyboard={false}
      onClose={close}
      width={760}
      destroyOnHidden
      title={
        invoice ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={MODAL_TITLE}>
              {invoice.supplier || "Supplier invoice"} · <span className={REF}>{invoice.invoiceNumber}</span>
            </span>
            {chip && (
              <Tooltip title={chip.tip}>
                <Pill tone={chip.tone}>{chip.label}</Pill>
              </Tooltip>
            )}
          </div>
        ) : (
          "Supplier invoice"
        )
      }
    >
      {query.isLoading && (
        <div className="py-10 flex justify-center">
          <Spin />
        </div>
      )}
      {query.isError && (gone || !detail) && (
        <Alert type="error" showIcon message={gone ? "This supplier invoice is not there: it has no lines any more, or they were moved to another invoice." : `Could not load the invoice: ${apiErrorMessage(query.error)}`} />
      )}
      {detail && invoice && !gone && (
        <div className="flex flex-col gap-6">
          <StaleNotice since={staleSince(query)} onRetry={() => void query.refetch()} retrying={query.isFetching} />
          {(!detail.factsRead || !detail.claimsRead) && (
            <Alert
              type="warning"
              showIcon
              message={unreadText(detail.factsRead, detail.claimsRead)}
              action={
                <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className={BTN}>
                  Try again
                </button>
              }
            />
          )}
          <MarkPills invoice={invoice} empty={false} />
          <Facts
            invoice={invoice}
            events={detail.events}
            factsRead={detail.factsRead}
            documentFile={{
              file: detail.documentFile,
              gone: detail.documentGone,
              freshUrl: async () => (await query.refetch()).data?.documentFile?.contentUrl ?? null,
              retry: () => void query.refetch(),
              retrying: query.isFetching,
            }}
          />
          {notCollected.length > 0 && !invoice.paidOn && (
            <Alert
              type="warning"
              showIcon
              message="Not collected yet: the consignee has not paid us what this passes on to the agent"
              description={notCollected.map((l) => (
                <div key={l.lineId}>{notCollectedWords(l)}</div>
              ))}
            />
          )}
          <Section title="Actions">
            <PayableActions key={invoice.id} invoice={invoice} notCollected={notCollected} canDecide={detail.canDecide} onTyped={noteTyped} onMoved={moved} />
          </Section>
          <Section title={`Lines (${invoice.lines.length})`}>
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              <PayableLines lines={invoice.lines} />
            </div>
          </Section>
          <RefusedLines lines={detail.refusedLines} />
          {/* Anyone may raise one, as on the job's Claim tab (D15); never on a refused invoice. */}
          <Section title="Claims" extra={<RaiseClaim invoice={invoice} />}>
            <Claims claims={invoice.claims} read={detail.claimsRead} />
          </Section>
          <Section title="History">
            <History events={detail.events} />
          </Section>
        </div>
      )}
    </Drawer>
  );
}

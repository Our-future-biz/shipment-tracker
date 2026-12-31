"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dayjs from "dayjs";
import { Alert, App, Button, Checkbox, DatePicker, Dropdown, Input, Modal, Popover, Segmented, Select, Tooltip, type RefSelectProps } from "antd";
import {
  DownOutlined,
  EditOutlined,
  EllipsisOutlined,
  FilterOutlined,
  RightOutlined,
  SearchOutlined,
  FilePdfOutlined,
  FileTextOutlined,
  RollbackOutlined,
  SendOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { useIsFetching, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, apiErrorMessage } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { useAuth } from "@/lib/auth/AuthContext";
import { canChangeShipmentDetails, isDetailsManager } from "@/lib/shipmentEditRule";
import type { ShipmentItem } from "@/hooks/useShipments";
import { useShipmentMutations } from "@/hooks/useShipments";
import { useCustomerContacts } from "@/hooks/useCustomerContacts";
import { downloadInvoicePdf, invoicePdfSource, useInvoiceDocs, type InvoiceDoc, type InvoicePreview } from "@/hooks/useInvoiceDocs";
import { useFilePreview } from "@/hooks/useFilePreview";
import { PreviewButton } from "@/components/PreviewButton";
import { mailtoLink, openMailto } from "@/lib/mailto";
import { invoiceEmailTo, shipmentEmailSubject } from "@/app/shipments/_lib/shipmentEmail";
import { useToast } from "@/lib/toast";
import { businessToday, formatDate, SHORT_DATE_FORMATS } from "@/lib/date";
import { CURRENCIES } from "@/lib/enums";
import { invoicingKey } from "@/hooks/useInvoicing";
import { INVOICE_KEYS } from "@/hooks/useInvoiceQueue";
import { customerShipmentFinancialsKeys } from "@/hooks/useCustomerShipmentFinancials";
import { isTruckingCost } from "@/lib/truckingCosts";
import { money, round2 } from "@/lib/money";
import { chargeLabel } from "@/lib/chargeCodes";
import { statusLabel } from "@/lib/shipmentStatus";
import { SectionCard } from "@/components/SectionCard";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { Pill } from "@/components/Pill";
import { CARD, HINT, ICON_BTN, ICON_BTN_GHOST, LABEL_TEXT, LINK, REF, TD, TD_TOTAL, TH } from "@/styles/ui";
import { useCostsData } from "@/app/shipments/[jobNumber]/tabs/useCostsData";
import { RemeasureNotToldNotice } from "@/components/finance/RemeasureNotToldNotice";
import { lineTableRows, type LineTableRow as TableRow } from "../_lib/lineTable";
import { fxRateText } from "../_lib/fxRateText";
import { noAnswer } from "../_lib/issueAnswer";
import { VAT_LABEL } from "../_lib/vatLabel";
import { invoiceRecipient } from "../_lib/invoiceRecipient";
import { billingCurrencyOptions, billToCurrencies } from "../_lib/billToCurrencies";
import { IssuedInvoiceEmailModal, type IssuedInvoiceEmail } from "./IssuedInvoiceEmailModal";
import { CreditNoteModal } from "./CreditNoteModal";
import { useShipmentCreditRequests } from "@/hooks/useCreditOptions";
import { useShipmentChangeRequests } from "@/hooks/useInvoiceChangeAsk";
import { InvoiceChangeModal } from "./InvoiceChangeModal";
import { InvoiceCustomerSelect } from "./InvoiceCustomerSelect";
import { isOpenInvoice } from "../_lib/openInvoices";
import { useShipmentReceivables, type ReceivableItem } from "@/hooks/useReceivables";
import { useCreditWarningView } from "@/components/finance/CreditWarning";
import { useMasterJobSplitStanding } from "@/hooks/useMasterJobSplitStanding";
import { SPLIT_NOT_CHECKED, carriesShare, splitStandingWarning } from "@/lib/masterJobSplit";
import { blockingChangeOn, waitingOn } from "../_lib/waitingRequest";
import { arInvoiceHref, statusLabel as receivableStatusLabel, statusTitle as receivableStatusTitle, statusTone as receivableStatusTone } from "@/lib/accountsReceivable";

/** Billing currencies offered: the ones the company invoices in, out of the app's currencies. */
// Offered for a shipment without a customer; one with a customer is billed in that customer's currencies.
const BILLING_CURRENCIES = CURRENCIES.filter((c) => c === "CZK" || c === "EUR" || c === "USD");

/** VAT codes a line can be switched to; "" (offered first, with the rate it means) goes back to the default. */
const VAT_OPTIONS = (["Z69", "S21", "RC", "OUT"] as const satisfies readonly interfaces.SellingVatCode[]).map((value) => ({
  value,
  label: VAT_LABEL[value],
}));

/**
 * Operations release a job for billing by setting its Shipment Status to Billing (either direction). Billed comes after
 * it, so a billed job is released too, not warned about (mock test run).
 */
const isBillingStatus = (status: string | null | undefined) => /^Bill(ing|ed) \[(IMP|EXP|DOM)\]$/.test((status ?? "").trim());

/** §28 ZDPH: a tax document must be issued within 15 days of the DUZP. */
const MAX_DAYS_AFTER_DUZP = 15;

const czDate = (iso: string) => formatDate(iso) || "—";

/** The two views of the lines card: what goes on the next invoice, and what was invoiced already. */
type LinesView = "to_invoice" | "invoiced";
const INVOICE_STATUS: Record<interfaces.InvoiceDocStatus, { label: string; tone: "green" | "amber" | "slate" }> = {
  issued: { label: "Issued", tone: "green" },
  credited: { label: "Credited", tone: "amber" },
  // withdrawn on its issue day with a manager's approval, and issued again corrected
  cancelled: { label: "Cancelled", tone: "slate" },
};
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

interface FactProps {
  label: string;
  /** Grey 12px line(s) under the value. */
  sub?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** One fact of the strip at the top of the invoice, styled like the job card above it. */
const Fact = ({ label, sub, className = "", children }: FactProps) => (
  <div className={`min-w-0 ${className}`}>
    <div className={`${LABEL_TEXT} whitespace-nowrap`}>{label}</div>
    <div className="mt-1 min-h-7 text-[13px] text-slate-900 flex items-center flex-wrap gap-x-2 gap-y-1 break-words">{children}</div>
    {sub && <div className={`${HINT} leading-[18px]`}>{sub}</div>}
  </div>
);

/** The part of the panel shown: the Invoice tab or the Invoices & credit notes tab. */
export type InvoicePanelSection = "invoice" | "documents";

/**
 * The invoice for one shipment. Everything shown is the server's preview (the same
 * calculation that issuing uses): selling rows ticked for Invoice, VAT code per line,
 * ČNB rate valid on the DUZP, the customer and the issuer details. Issuing creates an
 * immutable tax document with a stored PDF; corrections go through a credit note.
 */
interface InvoicePanelProps {
  shipment: ShipmentItem;
  // null while another tab is open: nothing is shown, but what was picked here stays
  section: InvoicePanelSection | null;
  /** Told the DUZP the next invoice would get (the default, or the one picked here), for the job card. */
  onDuzpChange?: (iso: string) => void;
  /** Opens the Costs Breakdown tab (from the empty Invoice tab). */
  onOpenCosts?: () => void;
  /** false: no note that the job is not released for Billing yet (the shipment's own Issue invoice). */
  billingStatusWarning?: boolean;
  /**
   * Told whether an invoice is being issued or a PDF downloaded, so a dialog holding the panel stays
   * open meanwhile: closed, the panel would go and the email step after issuing with it.
   */
  onBusyChange?: (busy: boolean) => void;
}

// Why a customer picked here is not linked to the shipment.
const NOT_LINKED_HINT = "Only the user in the shipment's Handled By or Holiday Cover, or a manager, can link it to the shipment.";

export function InvoicePanel({ shipment, section, onDuzpChange, onOpenCosts, billingStatusWarning = true, onBusyChange }: InvoicePanelProps) {
  const toast = useToast();
  const { modal } = App.useApp();
  const queryClient = useQueryClient();
  const { data, billingCur } = useCostsData(shipment);
  const { updateShipment } = useShipmentMutations();
  // The shipment's Customer is one of its details (lib/shipmentEditRule): whoever may not change them
  // still picks whom to bill, but the pick is not linked to the shipment (the server would refuse it).
  const { user } = useAuth();
  const mayLinkCustomer = canChangeShipmentDetails(user, shipment);

  const [customerId, setCustomerId] = useState<string | undefined>(undefined);
  // Money collected for a handling agent goes on an invoice of its own, to the consignee (Council Outlay 18, M1).
  const [collectOnly, setCollectOnly] = useState(false);
  const hasCollect = (data?.sellingCosts ?? []).some((r) => r.collect);
  const collect = collectOnly && hasCollect;
  const [duzp, setDuzp] = useState<string | undefined>(undefined);
  // Counted up to draw the DUZP box anew, without the text typed in it (see checkDuzpText).
  const [duzpBox, setDuzpBox] = useState(0);
  const [note, setNote] = useState("");
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  // The request the server's answer did not come to, with the invoice it was for: the dialog keeps showing that one,
  // and Issue sends the very same request again, which gets the invoice it may have made.
  const [unanswered, setUnanswered] = useState<{ request: Parameters<typeof issue>[0]; preview: InvoicePreview } | null>(null);
  const closeConfirm = () => {
    setConfirmKey(null);
    setUnanswered(null);
  };
  const [creditTarget, setCreditTarget] = useState<{ doc: InvoiceDoc; key: string } | null>(null);
  // Partial credit notes asked of a manager: the one waiting shows on its invoice.
  const { data: creditRequests } = useShipmentCreditRequests(shipment.id);
  const waitingCredit = (invoiceId: string) => !!waitingOn(creditRequests, invoiceId);
  // Changing an invoice on its issue day (asked of a manager): the one waiting shows on its invoice.
  const [changeTarget, setChangeTarget] = useState<InvoiceDoc | null>(null);
  const { data: changeRequests } = useShipmentChangeRequests(shipment.id);
  const waitingChange = (invoiceId: string) => !!waitingOn(changeRequests, invoiceId);
  // On its issue day (Prague) and not credited in any part it can still be changed; a change asked already is opened there.
  const changeable = (d: InvoiceDoc) =>
    d.kind === "invoice" && d.status === "issued" && d.issueDate === businessToday() && !docs.some((c) => c.correctsInvoiceId === d.id);
  const [downloading, setDownloading] = useState<string | null>(null);
  // An issued invoice's or credit note's PDF, shown in the app's preview.
  const filePreview = useFilePreview();
  const [issuedEmail, setIssuedEmail] = useState<IssuedInvoiceEmail | null>(null);
  const { contacts: picContacts } = useCustomerContacts(shipment.customerId ?? "");
  // display only: the customer picker behind the pencil, and the VAT breakdown table
  const [pickingCustomer, setPickingCustomer] = useState(false);
  const [vatOpen, setVatOpen] = useState(false);
  // the lines card: its view, search and filters (display only)
  const [linesView, setLinesView] = useState<LinesView>("to_invoice");
  const [lineQuery, setLineQuery] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [openInvoices, setOpenInvoices] = useState<Set<string>>(() => new Set());
  const pencilRef = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const pickerRef = useRef<RefSelectProps>(null);
  const refocusPencil = useRef(false);

  // the preview is recomputed whenever the rows it is built from change
  const previewKey = useMemo(() => JSON.stringify([billingCur, data?.sellingCosts ?? []]), [billingCur, data?.sellingCosts]);
  const { preview, previewLoading, previewError, refetchPreview, docs, docsLoaded, docsError, refetchDocs, issue, isIssuing, credit, isCrediting } = useInvoiceDocs(shipment.id, {
    customerId,
    duzp,
    collect,
    previewKey,
  });

  // Has the customer paid? Each issued invoice's payment state, as Finance → Accounts Receivable reads it (D19).
  const receivables = useShipmentReceivables(shipment.id);
  const receivableOf = useMemo(() => new Map((receivables.data?.rows ?? []).map((r) => [r.id, r])), [receivables.data]);
  const receivablesFailed = receivables.isError && !receivables.data;
  const refetchReceivables = receivables.refetch;
  // An invoice or a credit note issued here changes what is owed: read again when the job's documents change.
  const docsSignature = docsLoaded ? docs.map((d) => `${d.id}:${d.status}`).join(",") : "";
  const lastDocsSignature = useRef<string | null>(null);
  useEffect(() => {
    if (!docsSignature) return;
    if (lastDocsSignature.current !== null && lastDocsSignature.current !== docsSignature) void refetchReceivables();
    lastDocsSignature.current = docsSignature;
  }, [docsSignature, refetchReceivables]);
  const paymentChip = (d: InvoiceDoc) =>
    d.kind === "invoice" && d.status === "issued" ? <PaymentChip row={receivableOf.get(d.id)} failed={receivablesFailed} /> : null;

  // Issuing runs on to its PDF and the email: until both are done the holder must keep the panel.
  const busy = isIssuing || isCrediting || downloading !== null;
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  // The queue's counts (to bill, lines invoiced) and the customer's Shipments tab figures come from the
  // same rows, so they are marked stale too.
  const refreshCosts = () => {
    void queryClient.invalidateQueries({ queryKey: INVOICE_KEYS.queueAll });
    void queryClient.invalidateQueries({ queryKey: customerShipmentFinancialsKeys.all });
    return queryClient.invalidateQueries({ queryKey: invoicingKey(shipment.id) });
  };

  // Mutations, so a second change can't start while one is still saving.
  const billingCurrency = useMutation({
    mutationFn: (currency: string) => api.invoicing.invoicingUpsertBillingSettings(shipment.id, { billingCurrency: currency }),
    onSuccess: refreshCosts,
    onError: () => toast.error("Failed to change the billing currency"),
  });

  const lineVat = useMutation({
    mutationFn: ({ sellingId, vatCode }: { sellingId: string; vatCode: interfaces.SellingVatCode | "" }) =>
      api.invoicing.invoicingUpdateSellingCost(shipment.id, sellingId, { vatCode }),
    onSuccess: refreshCosts,
    onError: (e) => toast.error(`Failed to change the VAT code: ${apiErrorMessage(e)}`),
  });

  // The text printed on a line: its own text (the selling row's `customer`), else the row's
  // Description, else the category.
  const lineText = useMutation({
    mutationFn: ({ sellingId, text }: { sellingId: string; text: string }) =>
      api.invoicing.invoicingUpdateSellingCost(shipment.id, sellingId, { customer: text }),
    onSuccess: refreshCosts,
    onError: (e) => toast.error(`Failed to change the line text: ${apiErrorMessage(e)}`),
  });

  // The tick is the selling row's "Invoice" flag, the same one Costs Breakdown shows.
  // Several rows at once (the header checkbox): every request runs to its end, and the rows are
  // reloaded even when one failed, so the table never shows a tick the server does not have.
  const lineTick = useMutation({
    mutationFn: async ({ sellingIds, invoice }: { sellingIds: string[]; invoice: boolean }) => {
      const results = await Promise.allSettled(
        sellingIds.map((id) => api.invoicing.invoicingUpdateSellingCost(shipment.id, id, { invoice })),
      );
      if (results.some((r) => r.status === "rejected")) throw new Error("Some lines could not be changed");
    },
    onSettled: refreshCosts,
    onError: () => toast.error("Failed to change which lines are invoiced"),
  });

  // The customer the invoice is for and the currencies it is billed in, as the server's preview has them
  // from the Customer Database: its default, then up to two secondary ones (billing in one of those asks
  // to confirm). Without a customer: CZK, EUR, USD.
  const billToId = customerId ?? (collect ? preview?.customerId : shipment.customerId) ?? undefined;
  // Its contacts, for the invoice e-mail's recipient when the shipment names none (user council B20).
  const { contacts: billToContacts } = useCustomerContacts(billToId ?? "");
  const billTo = billToCurrencies(preview, billToId);
  // Until the preview is the bill-to customer's, its currencies are not known: none is offered to switch to.
  const currenciesKnown = !billToId || preview?.customerId === billToId;
  const currencyOptions = billingCurrencyOptions(billTo, billingCur, BILLING_CURRENCIES);

  const changeBillingCurrency = (currency: string) => {
    if (!billTo?.secondaryCurrencies.includes(currency)) {
      billingCurrency.mutate(currency);
      return;
    }
    modal.confirm({
      title: `Bill ${billTo.companyName} in ${currency}?`,
      content: `${currency} is an alternative currency for this customer; their default is ${billTo.currency}. Do you really want to bill this shipment in ${currency}?`,
      okText: `Bill in ${currency}`,
      cancelText: `Keep ${billingCur}`,
      onOk: () => billingCurrency.mutateAsync(currency),
    });
  };

  const linkCustomer = useMutation({
    mutationFn: ({ id, companyName }: { id: string; companyName: string }) =>
      updateShipment({ id: shipment.id, data: { customer: companyName, customerId: id, expected: { customerId: "", customer: shipment.customer ?? "" } } }).then(() => companyName),
    onSuccess: (companyName) => toast.success(`${companyName} linked to ${shipment.jobNumber}`),
    onError: (e) => toast.error(`The customer is used for this invoice, but linking it to the shipment failed: ${apiErrorMessage(e)}`),
  });

  const handleLineVat = (sellingId: string | null, vatCode: interfaces.SellingVatCode | "") => {
    if (sellingId) lineVat.mutate({ sellingId, vatCode });
  };

  /** Picking a customer for a shipment that has none also links it, as on the shipment page, for whoever may. */
  const handlePickCustomer = (id: string, companyName: string) => {
    setCustomerId(id);
    if (!collect && !shipment.customerId && mayLinkCustomer) linkCustomer.mutate({ id, companyName });
  };

  const download = async (doc: Pick<InvoiceDoc, "id" | "number">) => {
    setDownloading(doc.id);
    try {
      await downloadInvoicePdf(doc.id);
      return true;
    } catch (e) {
      toast.error(`Could not download the PDF of ${doc.number}: ${apiErrorMessage(e)}`);
      return false;
    } finally {
      setDownloading(null);
    }
  };

  const confirmIssue = async () => {
    const shown = unanswered?.preview ?? preview;
    if (!confirmKey || !shown) return;
    // What the dialog shows goes with the request: the server issues no other invoice.
    const request = unanswered?.request ?? { ...(collect ? { collect: true } : {}), customerId, duzp, note: note.trim() || undefined, idempotencyKey: confirmKey, expectedGross: shown.gross, expectedStamp: shown.stamp };
    try {
      const { invoice } = await issue(request);
      closeConfirm();
      // Picked for this invoice only: the job's next one starts from the shipment again.
      setNote("");
      setCustomerId(undefined);
      setDuzp(undefined);
      toast.success(`Invoice ${invoice.number} issued`);
      const pdfSaved = await download(invoice);
      // The PDF first, then the email to put it in. The issued invoice stands whatever happens here.
      const to = invoiceRecipient(invoiceEmailTo(shipment, invoice.customerId, picContacts), {
        customerId: invoice.customerId,
        contactsOf: billToId ?? "",
        contacts: billToContacts,
      });
      const subject = shipmentEmailSubject(shipment);
      const href = mailtoLink({ to, subject });
      setIssuedEmail({ id: invoice.id, number: invoice.number, to, subject, href, pdfSaved });
      openMailto(href);
    } catch (e) {
      if (noAnswer(e)) {
        setUnanswered({ request, preview: shown });
        return;
      }
      // Refused: nothing was issued, and the dialog shows the invoice as it would be issued now.
      setUnanswered(null);
      toast.error(`The invoice was not issued: ${apiErrorMessage(e)}`);
    }
  };

  // The whole invoice (or what partial credit notes left of it), at once. Refused, the dialog stays open.
  const confirmCredit = async (reason: string) => {
    if (!creditTarget) return;
    try {
      const { invoice } = await credit({ invoiceId: creditTarget.doc.id, reason, idempotencyKey: creditTarget.key });
      toast.success(`Credit note ${invoice.number} issued`);
      await download(invoice);
    } catch (e) {
      toast.error(
        noAnswer(e)
          ? "The server's answer did not come. Try again: if the credit note was issued, you get that same one, never a second"
          : `The credit note was not issued: ${apiErrorMessage(e)}`,
      );
      throw e;
    }
  };

  const p = preview;
  // The invoiced customer's credit, read as the credit warning on a new quote or shipment reads it.
  const creditWarning = useCreditWarningView(p?.customerId ?? null);
  // Kept up to date while the invoice is looked at: a colleague may process the split meanwhile (fault 55).
  const split = useMasterJobSplitStanding(shipment.masterJobId, { watch: section === "invoice" });
  // It changed under the open panel: the split writes selling rows too (a demurrage sold on at cost), so the job's rows
  // are read again, and the preview with them.
  const standing = useRef(split.standing);
  useEffect(() => {
    if (standing.current && standing.current !== split.standing) void queryClient.invalidateQueries({ queryKey: invoicingKey(shipment.id) });
    standing.current = split.standing;
  }, [split.standing, queryClient, shipment.id]);
  const nextDuzp = duzp ?? p?.duzp;
  useEffect(() => {
    if (nextDuzp) onDuzpChange?.(nextDuzp);
  }, [nextDuzp, onDuzpChange]);
  const foreign = !!p && p.currency !== "CZK";

  // Issuing is allowed before the job reaches Billing (owner's decision), but it is flagged.
  const releasedForBilling = isBillingStatus(shipment.status);
  const notReleasedWarning = releasedForBilling || !billingStatusWarning
    ? ""
    : shipment.status
      ? `Shipment Status is "${statusLabel(shipment.status)}", not Billing — operations has not released this job for billing yet.`
      : "The job has no Shipment Status — it is not released for billing (Billing) yet.";

  const warnings: string[] = [];
  if (notReleasedWarning) warnings.push(notReleasedWarning);
  if (p) {
    const late = dayjs(p.issueDate).diff(dayjs(p.duzp), "day");
    if (late > MAX_DAYS_AFTER_DUZP) warnings.push(`DUZP is ${late} days before today — a tax document must be issued within ${MAX_DAYS_AFTER_DUZP} days of the DUZP (§28 ZDPH).`);
    if (p.roePct !== 100 && p.lines.some((l) => l.unitCurrency !== p.currency)) {
      warnings.push(`Lines in another currency are converted at the ČNB rate × ROE ${p.roePct} % (Exchange page). The CZK tax amounts use the pure ČNB rate.`);
    }
    // The server's own (no bank account in the billing currency, the customer's DIČ or status); the credit warning is below.
    warnings.push(...p.warnings);
  }
  // The customer over its credit limit or with overdue invoices, as a new quote or shipment warns of it
  // (Council Outlay 10, D21; user council B6): a warning only, never a stop.
  warnings.push(...creditWarning.lines);
  if (creditWarning.isError) warnings.push("The customer's credit could not be checked: look at their limit and overdue invoices before issuing.");
  // Its master job's costs not split to it yet, or changed since: a job billed already keeps the share it has either way.
  const firstInvoice = docsLoaded && !docs.some(isOpenInvoice);
  if (firstInvoice && split.checked) {
    const splitWarning = splitStandingWarning(shipment.masterJobMczNumber, split.standing, data && carriesShare(data.costs, shipment.masterJobId));
    if (split.isError) warnings.push(SPLIT_NOT_CHECKED);
    else if (splitWarning) warnings.push(`${splitWarning}.`);
  }
  const problems = p?.problems ?? [];
  // The invoice the dialog asks about: of a request without an answer, the one that was sent.
  const asked = unanswered?.preview ?? p;
  const vatPayer = p?.defaultVatCode !== "NP";
  // A change still being saved, or the job's rows read again after one: the preview is computed from
  // those rows, so until its own refetch it is a step behind what was just changed. Issuing waits for it
  // (and the server issues no other total than the one confirmed).
  const invoicingFetching = useIsFetching({ queryKey: invoicingKey(shipment.id) }) > 0;
  const savingChanges = billingCurrency.isPending || linkCustomer.isPending || lineVat.isPending || lineText.isPending || lineTick.isPending || invoicingFetching;
  // The lines are shown only with the job's invoices (see tableRows): nothing is issued unseen.
  // Nor before the master job's split was asked about: its warning would come after the invoice.
  const canIssue = !!p && problems.length === 0 && !previewLoading && !savingChanges && docsLoaded && (!firstInvoice || split.checked);
  const hasLines = !!p && p.lines.length > 0;
  // The table: the invoice's lines (ticked selling rows) and, greyed, the selling rows left unticked,
  // so a line can be put back. Kept in the Costs Breakdown order (see lineTableRows). Built only once the
  // job's invoices are in: without them a row billed already would be offered again.
  const sellingRows = (data?.sellingCosts ?? [])
    .filter((r) => !!r.collect === collect)
    // As the server prints it: the words for us are not for the consignee.
    .map((r) => (r.collect ? { ...r, description: r.description.replace(/^Collect for agent: /, "") } : r));
  const tableRows: TableRow[] = p ? lineTableRows(sellingRows, p.lines, docsLoaded ? docs : undefined) : [];
  const docsRetry = (
    <Button size="small" onClick={() => void refetchDocs()}>
      Retry
    </Button>
  );
  // as the server names a line: its own text, else the row's Description, else the category
  const rowDescription = (t: TableRow) =>
    t.line ? t.line.description : t.row!.customer.trim() || t.row!.description.trim() || chargeLabel(t.row!.category) || "Service";
  // A line's VAT, as shown on its row (rounded per line; the invoice's VAT is counted per rate).
  const vatOfLine = (l: interfaces.InvoiceDocLineItem) => round2((Number(l.net) * (Number(l.vatRate) || 0)) / 100) || 0;
  // The ČNB rate of the tax date is missing: amounts at another day's rate are not shown as the invoice's.
  const amountsKnown = !!p && p.amountsKnown !== false;
  // A ticked line the invoice leaves out, as it comes to 0.00 in its currency.
  const comesToZero = (t: TableRow) => !!p && t.ticked && !t.line && !!t.sellingId && (p.zeroLineIds ?? []).includes(t.sellingId);
  // An amount of the lines table: "…" while the preview does not have the line yet.
  const amountCell = (t: TableRow, of: (l: interfaces.InvoiceDocLineItem) => number) => {
    if (t.line) return amountsKnown ? money(of(t.line)) : EMPTY_CELL;
    if (comesToZero(t)) return "0.00";
    return t.ticked ? "…" : EMPTY_CELL;
  };
  const chosenVat = (id: string | null) => sellingRows.find((r) => r.id === id)?.vatCode ?? "";
  const retryPreview = (
    <Button size="small" loading={previewLoading} onClick={() => void refetchPreview()}>
      Retry
    </Button>
  );
  // Text left in the DUZP box that is no date: said, and the box goes back to the date the invoice has.
  const checkDuzpText = (text: string) => {
    const typed = text.trim();
    if (typed && SHORT_DATE_FORMATS.some((f) => dayjs(typed, f, true).isValid())) return;
    if (typed) toast.error(`"${typed}" is not a date (write it like 4.1.2027): the DUZP stays ${czDate(nextDuzp ?? "")}`);
    setDuzpBox((n) => n + 1);
  };
  const rowCurrency = (t: TableRow) => (t.line ? t.line.unitCurrency : t.row!.currency);
  const words = lineQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  // A currency picked earlier that no line has any more (billed, changed) no longer filters.
  const lineCurrencies = Array.from(new Set(tableRows.map(rowCurrency))).sort();
  const activeCurrencies = currencyFilter.filter((c) => lineCurrencies.includes(c));
  const shownRows = tableRows.filter(
    (t) => matches(rowDescription(t)) && (activeCurrencies.length === 0 || activeCurrencies.includes(rowCurrency(t))),
  );
  // Rows Trucking pushed are kept by Trucking: read-only here, as in Costs Breakdown.
  const isReadOnly = (t: TableRow) => isTruckingCost(sellingRows.find((r) => r.id === t.sellingId)?.sourceTruckingRef);
  // A master job's cost charged on, taken off the invoice, is sold for nothing: only a manager may (the
  // server refuses anyone else, who asks for the row's deletion in Costs Breakdown).
  const untickLocked = (t: TableRow) =>
    t.ticked && !isDetailsManager(user?.role ?? "") && !!sellingRows.find((r) => r.id === t.sellingId)?.sourceMasterJobRef;
  const tickLocked = (t: TableRow) => isReadOnly(t) || untickLocked(t);
  const tickable = shownRows.filter((t) => t.sellingId && !tickLocked(t));
  const tickedCount = tickable.filter((t) => t.ticked).length;
  const setTicks = (invoice: boolean) => {
    const sellingIds = tickable.filter((t) => t.ticked !== invoice).map((t) => t.sellingId!);
    if (sellingIds.length) lineTick.mutate({ sellingIds, invoice });
  };

  // Invoiced: the issued invoices of the job (credit notes stay in the Invoices & Credit Notes tab).
  const issuedInvoices = docs.filter((d) => d.kind === "invoice");
  const shownInvoices = issuedInvoices.filter(
    (d) =>
      (words.length === 0 || matches(d.number) || d.lines.some((l) => matches(l.description))) &&
      (statusFilter.length === 0 || statusFilter.includes(d.status)),
  );
  const toggleInvoice = (id: string) =>
    setOpenInvoices((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const activeFilters = linesView === "to_invoice" ? activeCurrencies : statusFilter;
  // the address on one line - its billing address when it has one, else its seat (whose one-line
  // text often holds the city already) - IČO and DIČ together on the next (no separator left hanging)
  const customerAddress = p?.customer
    ? [
        p.customer.address,
        !p.billingAddress && p.customer.address.includes(p.customer.city) ? "" : [p.customer.postalCode, p.customer.city].filter(Boolean).join(" "),
        p.customer.country && p.customer.country !== "CZ" ? p.customer.country : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const customerIds = p?.customer
    ? [p.customer.ico && `IČO ${p.customer.ico}`, p.customer.dic && `DIČ ${p.customer.dic}`].filter(Boolean).join(" · ")
    : "";
  // Who issues the invoice and where it is paid, as it will be printed (Organization page).
  const issuerIds = p?.issuer ? [p.issuer.ico && `IČO ${p.issuer.ico}`, p.issuer.dic && `DIČ ${p.issuer.dic}`].filter(Boolean).join(" · ") : "";
  const issuerBank = p?.bankAccount
    ? [p.bankAccount.bankName, p.bankAccount.iban || p.bankAccount.accountNumber].filter(Boolean).join(" · ")
    : "";

  // Closing the picker unmounts it: give keyboard focus back to the pencil, unless the user already moved on.
  const closePicker = () => {
    refocusPencil.current = !!pickerRef.current?.nativeElement?.contains(document.activeElement);
    setPickingCustomer(false);
  };
  useEffect(() => {
    if (pickingCustomer || !refocusPencil.current) return;
    refocusPencil.current = false;
    const active = document.activeElement;
    if (!active || active === document.body) pencilRef.current?.focus();
  }, [pickingCustomer]);

  // The same customer picker in both places; behind the pencil it opens at once and hides again when closed.
  const customerSelect = (behindPencil: boolean) => (
    <InvoiceCustomerSelect
      selectRef={behindPencil ? pickerRef : undefined}
      placeholder={p?.customer ? "Change customer" : "Pick customer"}
      disabled={linkCustomer.isPending}
      onPick={(id, companyName) => {
        if (!behindPencil) setPickingCustomer(false);
        handlePickCustomer(id, companyName);
      }}
      autoOpen={behindPencil}
      onClose={behindPencil ? closePicker : undefined}
    />
  );

  return (
    <>
      {section === "invoice" && (
        // Two cards in the SectionCard frame: who and when on top, what and how much below
        <div className="flex flex-col gap-4">
        {/* A remeasure difference the customer has not been told of yet: a warning, never a stop (Owl Council 2, S5). */}
        <RemeasureNotToldNotice shipmentId={shipment.id} reference={shipment.jobNumber} className="" />
        {hasCollect && (
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              aria-label="Which invoice"
              value={collect ? "collect" : "own"}
              options={[
                { value: "own", label: "The job's invoice" },
                { value: "collect", label: "Collected for the agent" },
              ]}
              onChange={(v) => {
                setCollectOnly(v === "collect");
                setCustomerId(undefined);
                setNote("");
              }}
            />
            <span className={HINT}>{collect ? "To the consignee: what it pays for the agent, owed on to the agent." : "What is collected for the agent goes on an invoice of its own."}</span>
          </div>
        )}
        {/* ── Customer and terms, in the job card's style ── */}
        <div className={CARD}>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-[repeat(2,minmax(0,1.6fr))_repeat(4,minmax(0,1fr))] gap-x-4 gap-y-3 px-4 py-4">
            {p && !p.customer ? (
              <Fact
                label="Bill to"
                className="col-span-2 xl:col-span-1"
                sub={
                  p.customerId
                    ? p.retryable
                      ? "Try again, or pick another one for this invoice."
                      : "It may have been deleted from the Customer Database. Pick another one for this invoice."
                    : mayLinkCustomer
                    ? collect
                      ? "Pick the consignee from the Customer Database. The shipment's customer stays as it is."
                      : "Pick one from the Customer Database — it is also linked to the shipment."
                    : `Pick one from the Customer Database for this invoice. ${NOT_LINKED_HINT}`
                }
              >
                <span className="font-medium text-warn">{!p.customerId ? (collect ? "The consignee is not linked" : "No customer linked") : p.retryable ? "The customer could not be read" : "Customer not found"}</span>
                {p.customerId && p.retryable && retryPreview}
                {customerSelect(false)}
              </Fact>
            ) : (
              // also while the preview loads or failed: a neutral dash, the picker still behind the pencil
              <Fact
                label="Bill to"
                className="col-span-2 xl:col-span-1"
                sub={
                  p?.customer && (
                    <>
                      {customerAddress && <div>{p.billingAddress ? `Billing address: ${customerAddress}` : customerAddress}</div>}
                      {customerIds && <div className="whitespace-nowrap">{customerIds}</div>}
                      {!shipment.customerId && customerId && (
                        <div className="mt-0.5">{!mayLinkCustomer
                            ? `Used for this invoice only. ${NOT_LINKED_HINT}`
                            : linkCustomer.isPending
                              ? "Linking to the shipment…"
                              : linkCustomer.isSuccess
                                ? "Linked to the shipment as its customer."
                                : "Used for this invoice only: linking it to the shipment failed."}</div>
                      )}
                    </>
                  )
                }
              >
                {pickingCustomer ? (
                  customerSelect(true)
                ) : (
                  <>
                    {p?.customer ? (
                      <span className="font-semibold min-w-0">
                        {p.customerId ? <Link href={`/customers/${p.customerId}`} className={LINK}>{p.customer.companyName}</Link> : p.customer.companyName}
                      </span>
                    ) : (
                      EMPTY_CELL
                    )}
                    <Tooltip title={p?.customer ? "Change customer" : "Pick customer"}>
                      <Button
                        ref={pencilRef}
                        type="text"
                        size="small"
                        icon={<EditOutlined />}
                        aria-label={p?.customer ? "Change customer" : "Pick customer"}
                        onClick={() => setPickingCustomer(true)}
                      />
                    </Tooltip>
                  </>
                )}
              </Fact>
            )}
            {/* The issuer as the invoice will print it: a wrong one is seen here, before issuing. */}
            <Fact
              label="Issued by"
              className="col-span-2 xl:col-span-1"
              sub={
                p?.issuer && (
                  <>
                    {issuerIds && <div className="whitespace-nowrap">{issuerIds}</div>}
                    <div>{issuerBank || `No bank account in ${p.currency}`}</div>
                  </>
                )
              }
            >
              {/* Details saved and then cleared come back with an empty name: not filled in either. */}
              {p?.issuer?.companyName.trim() ? <span className="font-semibold min-w-0">{p.issuer.companyName}</span> : p ? <span className="font-medium text-warn">Not filled in: an admin does it on the Organization page</span> : EMPTY_CELL}
            </Fact>
            <Fact label="Issue date">{p ? czDate(p.issueDate) : EMPTY_CELL}</Fact>
            <Fact label="DUZP">
              <DatePicker
                key={duzpBox}
                size="small"
                allowClear={false}
                format={SHORT_DATE_FORMATS}
                value={p ? dayjs(duzp ?? p.duzp) : null}
                onChange={(d) => d && setDuzp(d.format("YYYY-MM-DD"))}
                onBlur={(e) => checkDuzpText((e.target as HTMLInputElement).value ?? "")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") checkDuzpText((e.target as HTMLInputElement).value ?? "");
                }}
                className="w-[140px] max-w-full"
                aria-label="DUZP"
              />
            </Fact>
            <Fact label="Due date">{p ? czDate(p.dueDate) : EMPTY_CELL}</Fact>
            <Fact label="Currency">
              <Select size="small" value={billingCur} onChange={changeBillingCurrency} loading={billingCurrency.isPending} disabled={billingCurrency.isPending || !currenciesKnown} options={currencyOptions} labelRender={(o) => o.value} popupMatchSelectWidth={false} className="w-[84px]" aria-label="Billing currency" />
            </Fact>
          </div>
        </div>

        {/* ── Lines, totals and Issue ── */}
        <div className={`${CARD} overflow-clip`}>
          {/* ── The card's tabs, search and tools ── */}
          <div className="flex items-center gap-3 flex-wrap px-4 border-b border-slate-200">
            <div role="tablist" aria-label="Invoice lines" className="flex items-center gap-4 self-stretch">
              {(
                [
                  { key: "to_invoice", label: "To invoice", count: p ? p.lines.length : undefined },
                  { key: "invoiced", label: "Invoiced", count: docsLoaded ? issuedInvoices.length : undefined },
                ] as const
              ).map((t) => {
                const active = linesView === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLinesView(t.key)}
                    // the colours of the app's tab strip (RecordTabs), with a count on each tab
                    className={`flex items-center gap-2 py-3 -mb-px bg-transparent border-0 border-b-2 cursor-pointer text-[13px] whitespace-nowrap transition-colors ${
                      active ? "border-indigo-600 text-indigo-600 font-semibold" : "border-transparent text-slate-500 font-medium hover:text-slate-900"
                    }`}
                  >
                    {t.label}
                    {t.count !== undefined && (
                      <span className={`rounded-full px-2 text-[11px] font-semibold leading-5 tabular-nums ${active ? "bg-indigo-50 text-indigo-600" : "bg-slate-100 text-slate-500"}`}>
                        {t.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-2 ml-auto py-2">
              <Input
                placeholder={linesView === "to_invoice" ? "Search services..." : "Search invoices..."}
                aria-label={linesView === "to_invoice" ? "Search services" : "Search invoices"}
                prefix={<SearchOutlined className="text-slate-400" />}
                value={lineQuery}
                onChange={(e) => setLineQuery(e.target.value)}
                allowClear
                className="!w-56"
              />
              <Popover
                trigger="click"
                placement="bottomRight"
                content={
                  linesView === "to_invoice" ? (
                    <div className="flex flex-col gap-2 min-w-[160px]">
                      <div className={LABEL_TEXT}>Currency</div>
                      <Checkbox.Group
                        className="flex flex-col gap-1"
                        value={activeCurrencies}
                        onChange={(v) => setCurrencyFilter(v as string[])}
                        options={lineCurrencies.map((c) => ({ value: c, label: c }))}
                      />
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2 min-w-[160px]">
                      <div className={LABEL_TEXT}>Status</div>
                      <Checkbox.Group
                        className="flex flex-col gap-1"
                        value={statusFilter}
                        onChange={(v) => setStatusFilter(v as string[])}
                        options={Object.entries(INVOICE_STATUS).map(([value, x]) => ({ value, label: x.label }))}
                      />
                    </div>
                  )
                }
              >
                <Tooltip title="Filter">
                  <button
                    type="button"
                    aria-label="Filter"
                    className={`${ICON_BTN} ${activeFilters.length ? "!border-indigo-500 !text-indigo-600 !bg-indigo-50" : ""}`}
                  >
                    <FilterOutlined />
                  </button>
                </Tooltip>
              </Popover>
              <Dropdown
                trigger={["click"]}
                placement="bottomRight"
                menu={{
                  items: [
                    // ticking every line is the checkbox in the table header, so it is not repeated here
                    ...(linesView === "invoiced"
                      ? [
                          { key: "expand", label: "Expand all", disabled: shownInvoices.length === 0 },
                          { key: "collapse", label: "Collapse all", disabled: openInvoices.size === 0 },
                          ...(onOpenCosts ? [{ type: "divider" as const }] : []),
                        ]
                      : []),
                    ...(onOpenCosts ? [{ key: "costs", label: "Open Costs Breakdown" }] : []),
                  ],
                  onClick: ({ key }) => {
                    if (key === "expand") setOpenInvoices(new Set(shownInvoices.map((d) => d.id)));
                    if (key === "collapse") setOpenInvoices(new Set());
                    if (key === "costs") onOpenCosts?.();
                  },
                }}
              >
                <button type="button" aria-label="More actions" className={ICON_BTN}>
                  <EllipsisOutlined />
                </button>
              </Dropdown>
            </div>
          </div>

          {linesView === "to_invoice" && (
          <>
          <div className="px-4 pt-3 pb-4">
            {previewError && <Alert type="error" showIcon className="mb-3" message={`The invoice preview could not be loaded: ${apiErrorMessage(previewError)}`} action={retryPreview} />}

            {/* ── Lines ── */}
            {p && tableRows.length > 0 ? (
              // -mx-2: the cells' own padding lines the text up with the facts above
              <div className="overflow-x-auto -mx-2">
                {/* Fixed columns: the figures sit together on the right, the line text takes the rest */}
                <table className="w-full min-w-[880px] border-collapse table-fixed">
                  <thead>
                    <tr>
                      <th className={`${TH} w-10`}>
                        <Checkbox
                          checked={tickable.length > 0 && tickedCount === tickable.length}
                          indeterminate={tickedCount > 0 && tickedCount < tickable.length}
                          disabled={lineTick.isPending || tickable.length === 0}
                          onChange={(e) => setTicks(e.target.checked)}
                          aria-label="Put every line shown on the invoice"
                        />
                      </th>
                      {/* Service and VAT heads start where the text in their fields does (8px in) */}
                      <th className={`${TH} text-left !pl-4`}>Service</th>
                      <th className={`${TH} !text-right w-[72px]`}>Qty</th>
                      <th className={`${TH} !text-right w-[140px]`}>Price</th>
                      <th className={`${TH} text-left !pl-4 w-[150px]`}>VAT rate</th>
                      {/* each line without VAT, its VAT and with VAT; the totals sit under them */}
                      <th className={`${TH} !text-right w-[120px]`}>Net ({p.currency})</th>
                      <th className={`${TH} !text-right w-[110px]`}>VAT ({p.currency})</th>
                      <th className={`${TH} !text-right w-[130px]`}>Total ({p.currency})</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownRows.length === 0 && (
                      <tr>
                        <td colSpan={8} className={`${TD} text-center !text-slate-500 !py-6`}>
                          No lines match the search or filter.
                        </td>
                      </tr>
                    )}
                    {shownRows.map((t) => {
                      const l = t.line;
                      const description = rowDescription(t);
                      const muted = t.ticked ? "" : " !text-slate-400";
                      return (
                        <tr key={t.key}>
                          <td className={`${TD} w-8`}>
                            {t.sellingId && (
                              <Checkbox
                                checked={t.ticked}
                                disabled={lineTick.isPending || tickLocked(t)}
                                title={
                                  isReadOnly(t)
                                    ? "Kept by Trucking — change it there"
                                    : untickLocked(t)
                                      ? "A master job's cost charged on at cost: only a manager takes it off the invoice"
                                      : undefined
                                }
                                onChange={(e) => lineTick.mutate({ sellingIds: [t.sellingId!], invoice: e.target.checked })}
                                aria-label={`Put ${description} on the invoice`}
                              />
                            )}
                          </td>
                          <td className={`${TD}${muted}`}>
                            <LineTextField
                              row={sellingRows.find((r) => r.id === t.sellingId)}
                              shown={description}
                              readOnly={isReadOnly(t)}
                              muted={!t.ticked}
                              onSave={(sellingId, text) => lineText.mutateAsync({ sellingId, text })}
                            />
                          </td>
                          <td className={`${TD} text-right tabular-nums${muted}`}>{Number(l ? l.qty : t.row!.qty ?? 1) || 1}</td>
                          <td className={`${TD} text-right tabular-nums${muted}`}>
                            {money(Number(l ? l.unitPrice : t.row!.amount))} {l ? l.unitCurrency : t.row!.currency}
                          </td>
                          <td className={TD}>
                            {!l ? (
                              <span className="text-slate-400">{comesToZero(t) ? "0.00: left out" : t.ticked ? "…" : "Not invoiced"}</span>
                            ) : l.vatCode === "NP" ? (
                              <span className="text-slate-500">{VAT_LABEL.NP}</span>
                            ) : isReadOnly(t) ? (
                              <span className="text-slate-500" title="Kept by Trucking — change it there">
                                {VAT_LABEL[l.vatCode]}
                              </span>
                            ) : (
                              <Select<interfaces.SellingVatCode | "">
                                size="small"
                                value={chosenVat(l.sourceSellingCostId)}
                                // the closed box names the rate the line has, chosen or by default
                                labelRender={() => VAT_LABEL[l.vatCode]}
                                popupMatchSelectWidth={false}
                                onChange={(v) => handleLineVat(l.sourceSellingCostId, v)}
                                disabled={lineVat.isPending}
                                options={[{ value: "" as const, label: `Default (${VAT_LABEL[p.defaultVatCode]})` }, ...VAT_OPTIONS]}
                                className="w-full"
                                aria-label={`VAT code of ${l.description}`}
                              />
                            )}
                          </td>
                          <td className={`${TD} text-right tabular-nums${muted}`}>{amountCell(t, (x) => Number(x.net))}</td>
                          <td className={`${TD} text-right tabular-nums${muted}`}>{amountCell(t, vatOfLine)}</td>
                          <td className={`${TD} text-right tabular-nums font-medium${muted}`}>{amountCell(t, (x) => round2(Number(x.net) + vatOfLine(x)))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {/* the invoice's totals (the server's: VAT is counted per rate), each under its column */}
                  {hasLines && amountsKnown && (
                    <tfoot>
                      <tr>
                        <td colSpan={5} className={`${TD_TOTAL} align-middle`}>
                          <Button
                            type="text"
                            size="small"
                            icon={<DownOutlined rotate={vatOpen ? 180 : 0} className="!text-[10px]" />}
                            iconPosition="end"
                            aria-expanded={vatOpen}
                            aria-controls="invoice-vat-breakdown"
                            onClick={() => setVatOpen((o) => !o)}
                            className="-ml-2"
                          >
                            VAT breakdown
                          </Button>
                        </td>
                        <td className={`${TD_TOTAL} !text-right tabular-nums`}>{money(p.net)}</td>
                        <td className={`${TD_TOTAL} !text-right tabular-nums`}>{money(p.vat)}</td>
                        <td className={`${TD_TOTAL} !text-right tabular-nums !text-[14px] whitespace-nowrap`}>
                          {money(p.gross)} {p.currency}
                        </td>
                      </tr>
                      {foreign && (
                        <tr>
                          <td colSpan={8} className="px-2 pb-1 text-right tabular-nums text-[13px] text-slate-500">
                            = {money(p.grossCzk)} CZK (VAT {money(p.vatCzk)} CZK)
                          </td>
                        </tr>
                      )}
                    </tfoot>
                  )}
                </table>
              </div>
            ) : previewError ? null : docsError ? (
              <Alert type="error" showIcon message="The job's invoices could not be loaded, so what is still to invoice is not known." action={docsRetry} />
            ) : (!p && previewLoading) || !docsLoaded ? (
              <p className="text-[13px] text-slate-500 m-0 py-2">Loading the invoice preview…</p>
            ) : (
              <div className="border border-dashed border-slate-300 rounded-xl px-4 py-4 flex items-center gap-3 flex-wrap">
                <FileTextOutlined className="!text-[22px] !text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold text-slate-900">No lines to invoice yet</div>
                  <div className="text-[12px] text-slate-500">Selling costs ticked for Invoice show up here.</div>
                </div>
                {onOpenCosts && <Button onClick={onOpenCosts}>Open Costs Breakdown</Button>}
              </div>
            )}

            {/* ── Totals; the VAT summary per code folds out ── */}
            {p && hasLines && amountsKnown && (
              <>
                <div id="invoice-vat-breakdown" hidden={!vatOpen} className="overflow-x-auto mt-2">
                  <table className="border-collapse">
                    <thead>
                      <tr>
                        <th className={TH}>VAT</th>
                        <th className={`${TH} !text-right`}>Base {p.currency}</th>
                        <th className={`${TH} !text-right`}>VAT {p.currency}</th>
                        {foreign && <th className={`${TH} !text-right`}>Base CZK</th>}
                        {foreign && <th className={`${TH} !text-right`}>VAT CZK</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {p.vatSummary.map((v) => (
                        <tr key={v.vatCode} className="tabular-nums">
                          <td className={TD}>{VAT_LABEL[v.vatCode] ?? v.vatCode}</td>
                          <td className={`${TD} text-right`}>{money(v.base)}</td>
                          <td className={`${TD} text-right`}>{money(v.vat)}</td>
                          {foreign && <td className={`${TD} text-right`}>{money(v.baseCzk)}</td>}
                          {foreign && <td className={`${TD} text-right`}>{money(v.vatCzk)}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* ── What needs a look before issuing ── */}
            {warnings.length > 0 && (
              <div className="flex flex-col gap-2 mt-4">
                {warnings.map((x) => (
                  <div key={x} className="flex items-start gap-2 text-[13px] text-warn bg-warn-faint border border-warn-soft rounded-lg px-3 py-2">
                    <WarningOutlined className="mt-[3px]" />
                    <span>{x}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Issue: the card's own last row; it does not follow the scroll ── */}
          <div className="px-4 py-3 bg-slate-50/60 rounded-b-xl border-t border-slate-200 flex items-center gap-3 flex-wrap">
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note printed on the invoice (optional)"
              maxLength={300}
              className="flex-[1_1_200px] !min-w-[200px] max-w-[360px]"
              aria-label="Invoice note"
            />
            {/* status and button wrap together, so the button stays on the right */}
            <div className="flex-[3_1_360px] flex flex-wrap sm:flex-nowrap items-center justify-end gap-3 min-w-0">
              {/* what blocks issuing, or that nothing does: the whole sentence, on two lines if need be
                  (user council O18: cut at 1440 px, the end only in the button's tooltip) */}
              <span className={`basis-full sm:basis-auto min-w-0 max-w-[560px] text-[13px] leading-[18px] text-left sm:text-right ${canIssue ? "text-ok font-medium" : "text-slate-500"}`}>
                {/* every reason, so that curing one does not only bring up the next */}
                {problems.length ? problems.map((x) => <span key={x} className="block">{x}</span>) : canIssue ? "Ready to issue" : firstInvoice && !split.checked ? "Checking the split of the master job's costs…" : ""}
              </span>
              {p?.retryable && retryPreview}
              <Tooltip title={canIssue ? "" : problems.join(" · ")}>
                <Button type="primary" icon={<SendOutlined />} disabled={!canIssue} onClick={() => setConfirmKey(newKey())} className="max-w-full !h-auto min-h-[32px] !whitespace-normal sm:shrink-0 tabular-nums">
                  {p && hasLines && amountsKnown ? `Issue invoice · ${money(p.gross)} ${p.currency}` : "Issue invoice…"}
                </Button>
              </Tooltip>
            </div>
          </div>
          </>
          )}

          {/* ── Invoiced: the job's issued invoices, each folding out to its lines ── */}
          {linesView === "invoiced" && (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse">
                <thead>
                  <tr>
                    <th className={`${TH} w-10 !pl-4`}>
                      <span className="sr-only">Lines</span>
                    </th>
                    <th className={`${TH} text-left`}>Invoice</th>
                    <th className={`${TH} text-left`}>Date</th>
                    <th className={`${TH} !text-right`}>Items</th>
                    <th className={`${TH} !text-right`}>Total</th>
                    <th className={`${TH} text-left !pl-6 !pr-4`}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shownInvoices.length === 0 && (
                    <tr>
                      <td colSpan={6} className={`${TD} text-center !text-slate-500 !py-6`}>
                        {docsError ? (
                          <span className="inline-flex items-center gap-2">
                            The job&apos;s invoices could not be loaded. {docsRetry}
                          </span>
                        ) : !docsLoaded
                          ? "Loading the invoices…"
                          : issuedInvoices.length === 0
                            ? "No invoice issued for this job yet."
                            : "No invoices match the search or filter."}
                      </td>
                    </tr>
                  )}
                  {shownInvoices.map((d) => {
                    const open = openInvoices.has(d.id);
                    const status = INVOICE_STATUS[d.status];
                    return (
                      <Fragment key={d.id}>
                        <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => toggleInvoice(d.id)}>
                          <td className={`${TD} !pl-4`}>
                            <button
                              type="button"
                              aria-expanded={open}
                              aria-label={`${open ? "Hide" : "Show"} the lines of ${d.number}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleInvoice(d.id);
                              }}
                              className={ICON_BTN_GHOST}
                            >
                              <RightOutlined rotate={open ? 90 : 0} className="!text-[11px]" />
                            </button>
                          </td>
                          <td className={TD}>
                            {/* The PDF in the app's preview (Download is in it). Also when issuing could not
                                store one: the server makes it when it is asked for. */}
                            <span className="inline-flex items-center gap-1">
                              <Tooltip title="Preview the PDF">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void filePreview.open(invoicePdfSource(d));
                                  }}
                                  className={`bg-transparent border-0 p-0 ${REF} font-semibold text-indigo-600 hover:text-indigo-700 hover:underline cursor-pointer`}
                                >
                                  {d.number}
                                </button>
                              </Tooltip>
                              <PreviewButton fileName={`${d.number}.pdf`} onClick={() => void filePreview.open(invoicePdfSource(d))} />
                            </span>
                          </td>
                          <td className={`${TD} tabular-nums`}>{czDate(d.issueDate)}</td>
                          <td className={`${TD} text-right tabular-nums`}>{d.lines.length}</td>
                          {/* In the invoice's own currency, the CZK beside it for a foreign one (user council B13). */}
                          <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>
                            <div className="font-medium">
                              {money(Number(d.gross))} {d.currency}
                            </div>
                            {d.currency !== "CZK" && <div className="text-[12px] text-slate-500">{money(Number(d.grossCzk))} CZK</div>}
                          </td>
                          <td className={`${TD} !pl-6 !pr-4`}>
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <Pill tone={status.tone}>{status.label}</Pill>
                              {paymentChip(d)}
                            </span>
                          </td>
                        </tr>
                        {open && (
                          <tr>
                            <td colSpan={6} className="px-4 py-3 border-b border-slate-100 bg-slate-50/40">
                              <div className={`${CARD} px-3 py-1`}>
                                <table className="w-full border-collapse">
                                  <thead>
                                    <tr>
                                      <th className={`${TH} text-left`}>Service</th>
                                      <th className={`${TH} !text-right w-[8%]`}>Qty</th>
                                      <th className={`${TH} !text-right w-[18%]`}>Price</th>
                                      <th className={`${TH} text-left w-[16%] !pl-6`}>VAT</th>
                                      <th className={`${TH} !text-right w-[18%]`}>Net ({d.currency})</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {d.lines.map((l, i) => (
                                      <tr key={l.sourceSellingCostId ?? i}>
                                        <td className={TD}>{l.description}</td>
                                        <td className={`${TD} text-right tabular-nums`}>{Number(l.qty)}</td>
                                        <td className={`${TD} text-right tabular-nums`}>
                                          {money(Number(l.unitPrice))} {l.unitCurrency}
                                        </td>
                                        <td className={`${TD} !pl-6`}>{VAT_LABEL[l.vatCode] ?? l.vatCode}</td>
                                        <td className={`${TD} text-right tabular-nums`}>{money(Number(l.net))}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>
      )}

      {/* ── Issued documents ── */}
      {section === "documents" && (
        <SectionCard title="Invoices & credit notes">
          {docsError ? (
            <Alert type="error" showIcon message="The invoices and credit notes of this shipment could not be loaded." action={docsRetry} />
          ) : !docsLoaded ? (
            <p className="text-[13px] text-slate-500 m-0">Loading the invoices…</p>
          ) : docs.length === 0 ? (
            <p className="text-[13px] text-slate-500 m-0">None issued for this shipment yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse">
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td className={`${TD} ${REF} font-medium whitespace-nowrap`}>{d.number}</td>
                      <td className={TD}>
                        {/* The marks wrap among themselves, so the customer beside them keeps its line (user council B21). */}
                        <span className="inline-flex flex-wrap gap-1.5">
                          <Pill tone="slate">{d.kind === "credit_note" ? "Credit note" : "Invoice"}</Pill>
                          {d.status === "credited" && <Pill tone="amber">Credited</Pill>}
                          {d.status === "cancelled" && (
                            <Pill tone="slate" title="Cancelled on its issue day with a manager's approval: issued again corrected under the next number">
                              Cancelled
                            </Pill>
                          )}
                          {d.kind === "invoice" && d.status === "issued" && waitingChange(d.id) && <Pill tone="indigo">Change requested</Pill>}
                          {d.kind === "invoice" && d.status === "issued" && docs.some((c) => c.kind === "credit_note" && c.correctsInvoiceId === d.id) && (
                            <Pill tone="amber">Partly credited</Pill>
                          )}
                          {d.kind === "invoice" && d.status === "issued" && waitingCredit(d.id) && <Pill tone="indigo">Partial credit waiting</Pill>}
                          {paymentChip(d)}
                        </span>
                      </td>
                      <td className={`${TD} !text-slate-500 whitespace-nowrap`}>{czDate(d.issueDate)}</td>
                      <td className={TD}>
                        <span className="block max-w-[260px] truncate" title={d.customer.companyName}>
                          {d.customer.companyName}
                        </span>
                      </td>
                      <td className={`${TD} text-right tabular-nums font-medium whitespace-nowrap`}>{money(Number(d.gross))} {d.currency}</td>
                      <td className={`${TD} text-right whitespace-nowrap`}>
                        <span className="inline-flex items-center">
                          <PreviewButton fileName={`${d.number}.pdf`} onClick={() => void filePreview.open(invoicePdfSource(d))} />
                          <Button size="small" type="text" icon={<FilePdfOutlined />} loading={downloading === d.id} onClick={() => void download(d)}>
                            PDF
                          </Button>
                          {changeable(d) && (
                            <Tooltip
                              title={
                                waitingChange(d.id)
                                  ? "A change waits for a manager: open it to see it or take it back"
                                  : "Issued today: a manager can cancel it, so it is issued again corrected"
                              }
                            >
                              <Button size="small" type="text" icon={<EditOutlined />} onClick={() => setChangeTarget(d)}>
                                {waitingChange(d.id) ? "Change requested…" : "Request change…"}
                              </Button>
                            </Tooltip>
                          )}
                          {d.kind === "invoice" && d.status === "issued" && (
                            <Button size="small" type="text" icon={<RollbackOutlined />} onClick={() => setCreditTarget({ doc: d, key: newKey() })}>
                              Credit note…
                            </Button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* ── Confirm issuing ── */}
      <Modal
        open={!!confirmKey}
        title="Issue invoice"
        okText="Issue invoice"
        onOk={confirmIssue}
        confirmLoading={isIssuing}
        // Refused and read again, the invoice may have a problem now, shown in the dialog.
        okButtonProps={{ disabled: !canIssue && !unanswered }}
        onCancel={closeConfirm}
        destroyOnHidden
      >
        {asked && (
          <div className="text-[13px] text-slate-700 flex flex-col gap-2">
            <p className="m-0">
              Issue {vatPayer ? "a tax document" : "an invoice"} to <strong>{asked.customer?.companyName}</strong> for{" "}
              <strong className="tabular-nums">{money(asked.gross)} {asked.currency}</strong>
              {asked.currency !== "CZK" && <> (= {money(asked.grossCzk)} CZK)</>}, DUZP {czDate(asked.duzp)}, due {czDate(asked.dueDate)}.
            </p>
            {unanswered ? (
              <Alert
                type="error"
                showIcon
                message="The server's answer did not come, so the invoice may be issued or not. Press Issue invoice again: if it was issued, you get that same invoice, never a second one."
              />
            ) : (
              problems.length > 0 && <Alert type="error" showIcon message={problems.join("; ")} />
            )}
            {/* The rate the CZK amounts are counted at, and its fixing, before it is final (user council B16). */}
            {fxRateText(asked) && <p className="m-0 tabular-nums">{fxRateText(asked)}</p>}
            {/* What the card warned of, once more where the decision is made (user council B7): never a stop. */}
            {warnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                message={warnings.length === 1 ? warnings[0] : <div className="flex flex-col gap-0.5">{warnings.map((x) => <div key={x}>{x}</div>)}</div>}
              />
            )}
            <p className="m-0 text-slate-500">
              It gets the next number of {shipment.jobNumber}. Its PDF is then saved to your downloads and your e-mail program opens, for you to
              attach the PDF. An issued invoice can&apos;t be edited: today a manager can still cancel it for you to issue it again corrected
              (Request change…); after today a mistake is corrected with a credit note.
            </p>
          </div>
        )}
      </Modal>

      {issuedEmail && (
        <IssuedInvoiceEmailModal
          email={issuedEmail}
          downloading={downloading === issuedEmail.id}
          onDownload={() =>
            void download(issuedEmail).then((saved) => {
              if (saved) setIssuedEmail((e) => e && { ...e, pdfSaved: true });
            })
          }
          onClose={() => setIssuedEmail(null)}
        />
      )}

      {filePreview.modal}

      {/* ── Credit note: the whole invoice at once, or part of it asked of a manager ── */}
      <CreditNoteModal
        doc={creditTarget?.doc ?? null}
        onCreditWhole={confirmCredit}
        isCrediting={isCrediting}
        waitingChange={creditTarget ? blockingChangeOn(changeRequests, creditTarget.doc.id, businessToday()) : null}
        onClose={() => setCreditTarget(null)}
      />

      {/* ── Change on the issue day: asked of a manager, who cancels it to be issued again ── */}
      <InvoiceChangeModal doc={changeTarget} waitingCredit={changeTarget ? waitingOn(creditRequests, changeTarget.id) : null} onClose={() => setChangeTarget(null)} />
    </>
  );
}

interface LineTextFieldProps {
  /** The selling row the line is made from; none for a line of no current row. */
  row?: interfaces.SellingCostItem;
  /** The text the line shows now (the preview's, or the row's own). */
  shown: string;
  /** Kept by Trucking: shown as text, as in Costs Breakdown. */
  readOnly: boolean;
  /** An unticked line: greyed, as its other cells. */
  muted: boolean;
  onSave: (sellingId: string, text: string) => Promise<unknown>;
}

/**
 * The text printed on an invoice line, to rewrite before issuing. It starts as the row's
 * Description in Costs Breakdown (else its category); what is typed is kept as the line's own
 * text. Emptied, or set back to that name, the name is printed again and follows the Description.
 */
function LineTextField({ row, shown, readOnly, muted, onSave }: LineTextFieldProps) {
  if (!row || readOnly) return <>{shown}</>;
  return <LineTextInput key={row.id} row={row} muted={muted} onSave={onSave} />;
}

function LineTextInput({ row, muted, onSave }: { row: interfaces.SellingCostItem; muted: boolean; onSave: LineTextFieldProps["onSave"] }) {
  // the name printed when the row has no text of its own (as the server's invoice calculation)
  const fallback = row.description.trim() || chargeLabel(row.category) || "Service";
  const saved = row.customer.trim() || fallback;
  const [value, setValue] = useState(saved);
  const [editing, setEditing] = useState(false);
  // Follows the saved text (a save, another tab) - but never while the user is typing in it.
  const [shownSaved, setShownSaved] = useState(saved);
  if (!editing && saved !== shownSaved) {
    setShownSaved(saved);
    setValue(saved);
  }

  const commit = () => {
    setEditing(false);
    const typed = value.trim();
    if (!typed) setValue(fallback);
    const text = !typed || typed === fallback ? "" : typed;
    // only a real change is saved: a click in and out writes nothing
    if (text === row.customer.trim()) return;
    onSave(row.id, text).catch(() => setValue(saved));
  };

  return (
    <Input
      size="small"
      value={value}
      maxLength={200}
      onFocus={() => setEditing(true)}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onPressEnter={(e) => e.currentTarget.blur()}
      aria-label={`Text on the invoice for ${fallback}`}
      className={`!text-[13px] w-full${muted ? " !text-slate-400" : ""}`}
    />
  );
}

/**
 * Whether the customer paid an issued invoice (D19): its status on Finance → Accounts Receivable and, when it is
 * late, its days overdue (counted by the server, by the day in Prague), leading to the invoice there. Credited and
 * cancelled invoices say so with their own pill; credit notes need none.
 */
function PaymentChip({ row, failed }: { row: ReceivableItem | undefined; failed: boolean }) {
  if (!row) {
    // Not known is said, never left to read as nothing owed.
    return failed ? (
      <Pill tone="slate" title="Accounts Receivable could not be read">
        Payment not known
      </Pill>
    ) : null;
  }
  const overdue = row.marks.includes("overdue");
  return (
    <Tooltip title={`${receivableStatusTitle(row.status)}. Open on Accounts Receivable`}>
      <Link
        href={arInvoiceHref(row.id)}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex flex-wrap items-center gap-1 no-underline hover:opacity-80"
      >
        <Pill tone={receivableStatusTone(row.status)}>{receivableStatusLabel(row.status)}</Pill>
        {overdue && <Pill tone="red">{`${row.daysOverdue} day${row.daysOverdue === 1 ? "" : "s"} overdue`}</Pill>}
      </Link>
    </Tooltip>
  );
}

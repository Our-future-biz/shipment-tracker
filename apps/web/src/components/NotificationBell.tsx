"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Badge, Input, Popover } from "antd";
import { BellOutlined, SearchOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { endedNoticePopups, newNotices, noticePopupKey } from "@/lib/bellNotices";
import { bellRead } from "@/lib/bellRead";
import { useBellBeat } from "@/hooks/useBellBeat";
import { useWarehouseHandovers } from "@/hooks/useWarehouseHandovers";
import { confirmLeave, isOpenPage } from "@/lib/confirmLeave";
import { useToast } from "@/lib/toast";
import { useNoticeboard } from "@/hooks/useNoticeboard";
import { useFxAlerts, useInvalidateFx } from "@/hooks/useFx";
import { NoticeSeverityTag } from "@/app/dashboard/_components/NoticeSeverityTag";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime, formatDate, formatNoticeTime } from "@/lib/date";
import { fmtMoney, formatAmount } from "@/lib/money";
import { quoteChatHref } from "@/app/sales/_lib/quoteHref";
import { salesManagersHref } from "@/app/sales/_lib/tabs";
import { useWarehouseInquiryAnswers, type WarehouseInquiryItem } from "@/hooks/useWarehouseInquiries";
import { useMarginInquiryBell, type MarginInquiryItem, type MarginInquiryRow } from "@/hooks/useMarginInquiries";
import { useSellingAmountBell, type SellingAmountRequest } from "@/hooks/useSellingAmountRequests";
import { useCreditNoteRequestBell, type CreditNoteRequest } from "@/hooks/useCreditNoteRequests";
import { useInvoiceChangeRequestBell, type InvoiceChangeRequestItem } from "@/hooks/useInvoiceChangeRequests";
import { useSupplierInvoiceNotices, type PayableNotice } from "@/hooks/useSupplierInvoiceNotices";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { INVOICE_FIX_LABELS } from "@/app/invoicing/_lib/invoiceFixes";
import { useSalesPermissions } from "@/hooks/useSalesPermissions";
import { useSupplierApprovals, type SupplierApprovalItem } from "@/hooks/useSupplierApprovals";
import { useApprovalChatsUnread } from "@/hooks/useCompanyRegistration";
import { useImportInstructionsWaiting } from "@/hooks/useImportInstructions";
import { toLookAtHref, toLookAtWords } from "@/lib/sailingsToLookAt";
import { useAgentBookingsWaiting, useAgentWork, useSailingsToLookAt } from "@/hooks/useCoLoadingServices";
import { ApprovalChatDrawer } from "@/components/ApprovalChatDrawer";
import { useCustomsOfficeAnswers, type CustomsOfficeRequestItem } from "@/hooks/useCustomsOfficeRequests";
import { useCustomsVerdictNotices, type CustomsVerdictNotice } from "@/hooks/useShipmentAlerts";
import { useTrackingBell, useTrackingMarkRead, type TrackingBellNotice } from "@/hooks/useShipmentTracking";
import { useTruckingApprovals } from "@/hooks/useTruckingApprovals";
import { useTruckingBell } from "@/hooks/useTruckingBell";
import { consignmentHref, tripHref as truckingTripHref } from "@/lib/truckingLinks";
import { TRUCKING_APPROVALS_HREF, TRUCKING_APPROVALS_UNREAD, truckingApprovalsTitle, truckingBellTitle, truckingNobodyTitle } from "@/lib/truckingBell";
import { useCoverLineRead, useCoverNotesBell, type CoverMasterJobNotice, type CoverNotesNotice } from "@/hooks/useShipmentNotes";
import { coverLines, coverMasterJobLines, type CoverLine } from "@/lib/coverBell";
import { useDocumentChangeAnswers, type DocumentChangeRequestItem } from "@/hooks/useDocumentChangeRequests";
import { HINT, ICON_BTN_GHOST, LABEL_TEXT } from "@/styles/ui";
import { fold } from "@/lib/fold";
import { apInvoiceHref } from "@/lib/accountsPayable";
import { useReceivableNotices, useReceivableSeen, type ReceivableNotice } from "@/hooks/useReceivables";
import { arInvoiceHref } from "@/lib/accountsReceivable";
import { receivableNoticeText } from "@/app/accounts-receivable/_lib/receivables";
import { rememberNew } from "@/lib/bellMemory";
import { invalidateJobReleaseRequests, useReleaseRequestAnswers, type ReleaseRequestItem } from "@/hooks/useReleaseRequests";
import { useOperationsApprovalsWaiting } from "@/hooks/useOperationsApprovalsWaiting";
import { isReleaseAnswer, isWithdrawnApproval, releaseAnswerBy, releaseAnswersMark, releaseAnswerText, releaseAnswerTitle, releaseRequestHref } from "@/lib/paymentWarnings";
import { OPERATIONS_APPROVALS_HREF, operationsApprovalsLine } from "@/lib/operationsApprovals";

// On the company's calendar and clock (Prague), wherever the browser is.
const formatTime = (iso: string) => businessDateTime(iso);

// A mention in a shipment's or a quote's chat, as the bell lists it.
interface BellMention {
  key: string;
  unread: boolean;
  authorName: string;
  message: string;
  createdAt: string;
  /** Job no. or Sales Reference. */
  ref: string;
  href: string;
  place: string;
}

// Where a notification about a Sales Reference leads: the Quotes list with that quote's chat
// open (quoteChatHref). One about an Internal Reference opens the Shipments list with the shipment's chat.
const shipmentChatHref = (shipmentId: string) => `/shipments?chat=${encodeURIComponent(shipmentId)}`;

// Customs' verdict on a document of one of the user's shipments, as the bell says it.
const verdictTitle = (v: CustomsVerdictNotice) => `Customs ${v.status} · ${v.jobNumber}`;
const verdictText = (v: CustomsVerdictNotice) => `${v.fileName}${v.note ? ` — ${v.note}` : ""}`;

// What the bell says about a shipment's dates: its number first, which a narrow line must not cut off.
const trackingTitle = (n: TrackingBellNotice) => `${n.jobNumber} · ${n.title}`;
const TRACKING_DOT: Record<TrackingBellNotice["kind"], string> = { date_moved: "bg-amber-500", to_confirm: "bg-indigo-500", not_told: "bg-red-500" };

// A manager's answer to a request to replace an approved document, as the bell says it.
const documentAnswerTitle = (a: DocumentChangeRequestItem) => `Document change ${a.status === "approved" ? "approved" : "rejected"} · ${a.jobNumber}`;
const documentAnswerText = (a: DocumentChangeRequestItem) => `${a.newFileName}${a.comment ? ` — ${a.comment}` : ""}`;

// A manager's answer to a request to change a Customs Office, as the bell says it.
const officeAnswerTitle = (a: CustomsOfficeRequestItem) => `Customs Office ${a.status === "approved" ? "approved" : "rejected"} · ${a.jobNumber}`;
const officeAnswerText = (a: CustomsOfficeRequestItem) => `${a.toOffice}${a.comment ? ` — ${a.comment}` : ""}`;

// Who answers the operations approvals of Shipments → Managers (the server's roles for its Approvals tab).
const OPERATIONS_MANAGER_ROLES: readonly string[] = ["superadmin", "admin", "manager"];
const OPERATIONS_APPROVALS_TEXT = "Documents, Customs Offices and releases · answer them on Shipments → Managers";

// A warehouse answer as the bell says it.
const answerTitle = (a: WarehouseInquiryItem) => `Warehouse ${a.inquiry.status === "approved" ? "approved" : "rejected"} ${a.quoteNumber}`;
const answerText = (a: WarehouseInquiryItem) => {
  const what = `${a.inquiry.pieces} colli of 12.5 t or more${a.customerName ? ` · ${a.customerName}` : ""}`;
  return a.inquiry.status === "approved"
    ? `${what}: EUR ${a.inquiry.priceEurPerPiece ?? 0} per piece${a.inquiry.comment ? ` — ${a.inquiry.comment}` : ""}`
    : `${what}: ${a.inquiry.comment}`;
};

// A margin question waiting for this manager, and a manager's answer to a rep, as the bell says them.
const czkText = (n: number | null) => (n === null ? "unknown" : formatAmount(Math.round(n), "CZK"));
const waitingTitle = (r: MarginInquiryRow) => `Discount waiting · ${r.inquiry.quoteNumber}`;
const waitingText = (r: MarginInquiryRow) =>
  `${r.inquiry.requestedByName || "A rep"} asks for ${czkText(r.inquiry.snapshot.marginCzk)}${r.customer ? ` · ${r.customer}` : ""} — ${r.inquiry.reason}${r.inquiry.escalated ? " · waiting long" : ""}`;
// A new supplier waiting for a manager, and the manager's answer to whoever added it from a quote.
const supplierWaitingTitle = (a: SupplierApprovalItem) => `${a.registered ? "Company registered" : "Supplier waiting approval"} · ${a.companyName}`;
const supplierWaitingText = (a: SupplierApprovalItem) =>
  a.registered ? `Through ${a.requestedBy || "a colleague"}'s link${a.alreadyInDatabase ? " · already in the database" : ""} · waiting for approval` : `${a.requestedBy || "A colleague"} added it from ${a.quoteNumber || "a quote"}`;
const supplierAnswerTitle = (a: SupplierApprovalItem) => `${a.registered ? "Registration" : "Supplier"} ${a.decision === "approved" ? "approved" : "declined"} · ${a.companyName}`;
const supplierAnswerText = (a: SupplierApprovalItem) =>
  a.decision === "approved"
    ? `${a.quoteNumber ? `${a.quoteNumber} can be sent` : "It can be used"}${a.comment ? ` — ${a.comment}` : ""}`
    : `${a.comment}${a.quoteNumber ? ` — pick another supplier on ${a.quoteNumber}` : ""}`;
const marginAnswerTitle = (a: MarginInquiryItem) => `Margin ${a.status === "approved" ? "approved" : "rejected"} · ${a.quoteNumber}`;
const marginAnswerText = (a: MarginInquiryItem) =>
  a.status === "approved"
    ? `${a.decision === "counter" ? "Down to " : ""}${czkText(a.approvedMarginCzk)}${a.comment ? ` — ${a.comment}` : ""}`
    : a.comment;
// A shipment's request to sell below the cost, waiting for a manager, and the answer to whoever asked.
const sellingMoney = (amount: string, currency: string) => fmtMoney(Number(amount), currency, true);
const sellingWaitingTitle = (r: SellingAmountRequest) => `${r.kind === "remove" ? "Selling row to delete" : "Selling below cost"} waiting · ${r.jobNumber}`;
const sellingWaitingText = (r: SellingAmountRequest) =>
  `${r.requestedByName || "A colleague"} ${r.kind === "remove" ? "asks to delete it" : `asks ${sellingMoney(r.requestedAmount, r.currency)}`}, the cost is ${sellingMoney(r.costAmount, r.currency)} — ${r.reason}`;
// A request somebody else's change ended is no longer needed: nobody rejected it, and its comment says what changed.
const sellingAnswerWord = (r: SellingAmountRequest) => (r.status === "approved" ? "approved" : r.status === "withdrawn" ? "no longer needed" : "rejected");
const sellingAnswerTitle = (r: SellingAmountRequest) => `${r.kind === "remove" ? "Deleting the selling row" : "Selling amount"} ${sellingAnswerWord(r)} · ${r.jobNumber}`;
const sellingAnswerText = (r: SellingAmountRequest) =>
  r.status === "withdrawn" ? r.comment : r.kind === "remove"
    ? r.comment || (r.status === "approved" ? "The row is off the shipment's selling" : "")
    : r.status === "approved"
      ? `${sellingMoney(r.requestedAmount, r.currency)}${r.comment ? ` — ${r.comment}` : ""}`
      : `${sellingMoney(r.requestedAmount, r.currency)}: ${r.comment}`;
// A request to credit an invoice in part, waiting for a manager, and the answer to whoever asked.
const creditWaitingTitle = (r: CreditNoteRequest) => `Partial credit note waiting · ${r.invoiceNumber}`;
const creditWaitingText = (r: CreditNoteRequest) =>
  `${r.requestedByName || "A colleague"} asks to credit ${formatAmount(Number(r.gross), r.currency)} of ${formatAmount(Number(r.invoiceGross), r.currency)} (${r.jobNumber}, ${r.customerName}) — ${r.reason}`;
// A request the app took back (the invoice was credited or cancelled meanwhile) is told too, with why (user council B5).
const creditAnswerTitle = (r: CreditNoteRequest) =>
  `Partial credit note on ${r.invoiceNumber} ${
    r.status === "approved" ? `approved${r.creditNoteNumber ? ` (${r.creditNoteNumber})` : ""}` : r.status === "withdrawn" ? "withdrawn" : "rejected"
  }`;
const creditAnswerText = (r: CreditNoteRequest) =>
  r.status === "approved"
    ? `${formatAmount(Number(r.gross), r.currency)} credited · ${r.jobNumber}${r.comment ? ` — ${r.comment}` : ""}`
    : r.status === "withdrawn"
      ? `Withdrawn: ${r.comment}`
      : `Rejected: ${r.comment}`;
// A request to change an invoice on its issue day, waiting for a manager (today only), and the answer
// to whoever asked: approved cancels the invoice, to be issued again corrected; unanswered by midnight, it expires.
const changeWaitingTitle = (r: InvoiceChangeRequestItem) => `Invoice change waiting · ${r.invoiceNumber}`;
const changeWaitingText = (r: InvoiceChangeRequestItem) =>
  `${r.requestedByName || "A colleague"} asks to change ${r.invoiceNumber} (${r.jobNumber}, ${r.customerName}), today only: ${r.fixes.map((f) => INVOICE_FIX_LABELS[f] ?? f).join(", ")} — ${r.reason}`;
const changeAnswerTitle = (r: InvoiceChangeRequestItem) =>
  `Change of ${r.invoiceNumber} ${
    r.status === "approved" ? "approved: the invoice is cancelled — issue it again corrected" : r.status === "expired" ? "expired" : r.status === "withdrawn" ? "withdrawn" : "rejected"
  }`;
const changeAnswerText = (r: InvoiceChangeRequestItem) =>
  r.status === "approved"
    ? `${r.jobNumber}${r.comment ? ` — ${r.comment}` : ""}`
    : r.status === "expired"
      ? r.comment || "Not answered on the invoice's issue day"
      : r.status === "withdrawn"
        ? `Withdrawn: ${r.comment}`
        : `Rejected: ${r.comment}`;
// Accounts Payable (Council Outlay 9, D10): how many supplier invoices wait for a manager (approved on the
// Accounts Payable page), and an invoice someone else booked on one of the user's jobs, until it is opened.
const handoversTitle = (n: number) => `${n} warehouse hand-over${n === 1 ? "" : "s"} failed`;
const payablesWaitingTitle = (n: number) => `${n} supplier invoice${n === 1 ? "" : "s"} to approve`;
const payableBookedTitle = (b: PayableNotice) => `${b.supplier || "A supplier"} invoice ${b.invoiceNumber || "(no number)"} booked on ${b.jobs.join(", ") || "a job"}`;
// What the supplier is owed, as Accounts Payable shows it: with VAT once the invoice's total is known.
const payableBookedText = (b: PayableNotice) => b.amounts.map((a) => `${formatAmount(a.amount, a.currency)} ${a.withVat ? "with VAT" : a.estimated ? "without VAT, an estimate" : "without VAT"}`).join(" + ");
const payableBookedFlags = (b: PayableNotice) => [b.aboveEstimate && "above estimate", b.jobBilled && "job already invoiced"].filter((f): f is string => !!f);
// Accounts Receivable (Council Outlay 10, D18): a customer invoice of the user's jobs or customers on its first overdue
// day, then at 14 and 30 days, and a late one paid - each until it is opened.
const NO_RECEIVABLE_NOTICES: ReceivableNotice[] = [];
const receivableTitle = (n: ReceivableNotice) =>
  n.milestone === "paid"
    ? `${n.customer || "A customer"} paid invoice ${n.number} (it was overdue)`
    : `Invoice ${n.number} of ${n.customer || "a customer"} is ${n.daysOverdue} day${n.daysOverdue === 1 ? "" : "s"} overdue`;
// …with "a payment may be waiting on a bank statement" when the server says so (mock test council n1).
const receivableText = (n: ReceivableNotice) => receivableNoticeText(n);
const changeAnswerDot = (r: InvoiceChangeRequestItem) => (r.status === "approved" ? "bg-emerald-500" : r.status === "rejected" ? "bg-red-500" : "bg-slate-400");

// How long a read notification stays under the bell, in the "Last 7 days" view.
const READ_KEEP_DAYS = 7;
const READ_KEEP_MS = READ_KEEP_DAYS * 86_400_000;
const keptSince = (iso: string | null | undefined, now: number) => !!iso && now - Date.parse(iso) <= READ_KEEP_MS;

// The search box: every word must appear somewhere in the item, case and accents ignored (the
// stroked letters too: "lodz" finds "Łódź").
const matchesAll = (q: string, ...fields: (string | null | undefined)[]) => {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(fields.filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
};

const DASHBOARD = "/dashboard";
const noticeHref = (id: string) => `${DASHBOARD}?notice=${id}`;
const NOTICE_TOAST_TYPE: Record<string, "info" | "warning" | "error"> = { info: "info", warning: "warning", critical: "error" };

// What the signed-in user has not looked at yet: noticeboard posts from colleagues, chat
// messages that tag them with @, and the warehouse's answers to their questions about pieces of
// 12.5 t or more on a quote. A new one pops up as a notification; they stay
// under the bell until the notice or the shipment's chat (mentions) is opened. Read ones stay
// another 7 days in the "Last 7 days" view, and the search box looks through what is shown.
export function NotificationBell() {
  const router = useRouter();
  const { notify, dismiss } = useToast();
  // At the bottom of the page: they come unasked, and at the top they lay over the page's own buttons and search
  // (a click on Post Notice met the pop-up instead).
  const toast = useMemo(() => ({ notify: (popup: Parameters<typeof notify>[0]) => notify({ placement: "bottomRight", ...popup }) }), [notify]);
  // Everything below is read on one beat, as one request (lib/bellRead).
  useBellBeat(["shipment-comments", "mentions"], 15_000);
  const { data: mentionData } = useQuery({
    queryKey: ["shipment-comments", "mentions"],
    queryFn: () => bellRead("shipmentMentions", () => api.shipments.commentMentions()),
  });
  // Unread mentions and read ones of the last 7 days (the server says which is which).
  // …and in a quote's chat (a thread shared by the quote and its revisions).
  useBellBeat(["sales-quote-comments", "mentions"], 15_000);
  const { data: quoteMentionData } = useQuery({
    queryKey: ["sales-quote-comments", "mentions"],
    queryFn: () => bellRead("quoteMentions", () => api.quotes.quoteCommentMentions()),
  });
  // Each kind as the bell lists it: where it was said (job no. or Sales Reference) and where a
  // click leads; undefined while its answer is not here. Both together, newest first.
  const shipmentMentions: BellMention[] | undefined = mentionData?.mentions.map((m) => ({
    ...m,
    key: `s:${m.id}`,
    ref: m.jobNumber,
    href: shipmentChatHref(m.shipmentId),
    place: "a shipment",
  }));
  const quoteMentions: BellMention[] | undefined = quoteMentionData?.mentions.map((m) => ({
    ...m,
    key: `q:${m.id}`,
    ref: m.quoteNumber,
    href: quoteChatHref(m.quoteNumber),
    place: "a quote",
  }));
  const allMentions: BellMention[] = [...(shipmentMentions ?? []), ...(quoteMentions ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // ČNB rates still missing after the 16:00 pull — admins only; they clear themselves once
  // the rates arrive.
  const { user } = useAuth();
  const isAdmin = user?.role === "admin" || user?.role === "superadmin";
  const { data: fxAlertData } = useFxAlerts(isAdmin);
  const invalidateFx = useInvalidateFx();
  const fxAlerts = isAdmin ? (fxAlertData?.alerts ?? []) : [];
  const { announcements, viewer, hasLoaded: noticesLoaded, isError: noticesError, loadError: noticesErrorText, reload: reloadNotices } = useNoticeboard();
  // Kept until the noticeboard is here: each new try (one a beat) clears the query's error while it runs, and the
  // bell would say "Nothing new." until it fails again.
  const [noticesFailure, setNoticesFailure] = useState<string | null>(null);
  const failure = noticesLoaded ? null : noticesError ? (noticesErrorText ?? "") : noticesFailure;
  if (failure !== noticesFailure) setNoticesFailure(failure);
  const noticesFailed = failure !== null;
  // The warehouse answered a quote inquiry this user sent; it leaves the bell once opened.
  const { answers: warehouseAnswers, hasLoaded: answersLoaded, seen: answerSeen } = useWarehouseInquiryAnswers();
  // A manager answered this user's request to change a Customs Office; it leaves the bell once opened.
  const { answers: officeAnswers, hasLoaded: officeAnswersLoaded, seen: officeAnswerSeen } = useCustomsOfficeAnswers();
  // A manager answered this user's request to replace an approved document.
  const { answers: documentAnswers, hasLoaded: documentAnswersLoaded, seen: documentAnswerSeen } = useDocumentChangeAnswers();
  // A manager answered this user's request to release a job held for payment (Council Outlay 11, D16): approved,
  // the user releases it themselves while the approval can be used, and the bell says so. A request the app
  // closed because the job was released another way is no answer, and is never listed; an approval a manager withdrew
  // after giving it is told too, as the asker had read it as approved.
  const { answers: releaseAnswersRead, hasLoaded: releaseAnswersLoaded, seen: releaseAnswerSeen } = useReleaseRequestAnswers();
  const releaseAnswers = useMemo(() => releaseAnswersRead.filter(isReleaseAnswer), [releaseAnswersRead]);
  // A page that is open shows where its job's request stands (the House BoL Release row, a release dialog): when
  // an answer arrives here, or an approval is used, that page reads its job's request again - not only on reload.
  const queryClient = useQueryClient();
  const releaseAnswersChanged = releaseAnswersMark(releaseAnswers);
  useEffect(() => {
    if (releaseAnswersLoaded) invalidateJobReleaseRequests(queryClient);
  }, [releaseAnswersChanged, releaseAnswersLoaded, queryClient]);
  // For managers: what waits on Shipments → Managers → Approvals, as one line (0 queues for anyone else).
  const isOperationsManager = !!user && OPERATIONS_MANAGER_ROLES.includes(user.role);
  const { queues: approvalQueues, allRead: approvalsAllRead } = useOperationsApprovalsWaiting(isOperationsManager);
  const approvalsLine = operationsApprovalsLine(approvalQueues);
  const approvalsWaiting = approvalsLine?.count ?? 0;
  // And what this manager may answer on Trucking → Managers → Approvals (Council Outlay 16, D16).
  // A part not read makes it "2+"; nothing read is said, never "nothing waits".
  const { approvals: truckingApprovals, isError: truckingApprovalsFailed } = useTruckingApprovals({ enabled: isOperationsManager, bell: true });
  const truckingRead = { approvals: truckingApprovals, isError: truckingApprovalsFailed };
  const truckingToAnswer = truckingApprovals?.yours ?? 0;
  const truckingLine = truckingApprovalsTitle(truckingRead);
  // For an admin: what every manager at work is barred from. One more manager, or one coming back, answers it.
  const truckingNobodyLine = isAdmin ? truckingNobodyTitle(truckingRead) : null;
  // Customs approved or declined a document of a shipment this user is the Person in Charge or Holiday Cover of.
  const { verdicts, hasLoaded: verdictsLoaded, seen: verdictSeen } = useCustomsVerdictNotices();
  // A date of a shipment this user is on moved, waits to be confirmed, or no longer holds what the customer was told.
  const { notices: trackingNotices, hasLoaded: trackingLoaded } = useTrackingBell();
  const { mutate: markTrackingRead } = useTrackingMarkRead();
  // Shipments somebody else made this user the Handled By or Holiday Cover of, with their open to-dos if any,
  // until the user opens the line or the shipment's Notes To-Do tab (the server lists them only until then).
  const { notices: coverNotices, masterJobs: coverMasterJobs, hasLoaded: coverLoaded } = useCoverNotesBell();
  const { mutate: markCoverRead } = useCoverLineRead();
  // Margin questions this user is told about (the owner's manager, or an admin once it waits
  // long), and managers' answers to their questions or quotes (Council Outlay 6).
  const { waiting: marginWaiting, answers: marginAnswers, hasLoaded: marginLoaded, seen: marginSeen } = useMarginInquiryBell();
  // Requests to sell below the cost: waiting, for every manager; answered, for whoever asked.
  const { waiting: sellingWaiting, answers: sellingAnswers, hasLoaded: sellingLoaded, seen: sellingSeen } = useSellingAmountBell();
  // Requests to credit an invoice in part: waiting, for every manager; answered, for whoever asked.
  const { waiting: creditWaiting, answers: creditAnswers, hasLoaded: creditLoaded, seen: creditSeen } = useCreditNoteRequestBell();
  // Requests to change an invoice on its issue day: waiting, for every manager; answered or expired, for whoever asked.
  const { waiting: changeWaiting, answers: changeAnswers, hasLoaded: changeLoaded, seen: changeSeen } = useInvoiceChangeRequestBell();
  // Supplier invoices: how many wait for a manager (0 for anyone else), and the ones booked on this user's jobs (D10).
  const { toApprove: payablesToApprove, booked: payablesBooked, hasLoaded: payablesLoaded, seen: payableSeen } = useSupplierInvoiceNotices();
  // Warehouse: hand-overs that failed for good and wait for a manager to send them again (Owl Council 2, T10).
  // Asked only for a superadmin, admin or manager; 0 for everyone else.
  const handovers = useWarehouseHandovers();
  const handoversFailed = handovers.shipmentUpdatesFailed + handovers.truckingFailed;
  // Trucking: a transport order rejected, or not confirmed by 14:00 the day before (Owl Council 3, M7) -
  // for who sent it and the managers.
  const { notices: truckingNotices, markRead: markTruckingRead } = useTruckingBell();
  // Customer invoices overdue on the user's jobs or customers, and late ones paid (D18).
  const { data: receivablesForMe } = useReceivableNotices();
  const receivableNotices = receivablesForMe?.notices ?? NO_RECEIVABLE_NOTICES;
  const receivablesLoaded = receivablesForMe !== undefined;
  const receivableSeen = useReceivableSeen();
  // New suppliers added from quotes: a manager is told what waits, whoever added one the answer.
  const { canManageSales } = useSalesPermissions();
  const { approvals: supplierApprovals, hasLoaded: suppliersLoaded, seen: supplierSeen } = useSupplierApprovals();
  const supplierWaiting = canManageSales ? supplierApprovals.filter((a) => a.status === "pending") : [];
  const supplierAnswers = supplierApprovals.filter((a) => a.decision !== "" && !!user && a.requestedByUserId === user.id);
  // The chats on companies in Company approval with something new for the user.
  const { chats: approvalChats } = useApprovalChatsUnread();
  const { waiting: importInstructions } = useImportInstructionsWaiting();
  // Handling agents' bookings on a sailing: told until they are accepted or refused.
  const agentBookings = useAgentBookingsWaiting();
  // On import services: what the agent asks us for, and what it did in our boxes by itself.
  const agentWork = useAgentWork();
  // The sailings with a red mark (Council Outlay 19, K5): one line, which goes away when its cause does.
  const toLookAt = useSailingsToLookAt();
  const [approvalChat, setApprovalChat] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  // The panel is not an antd menu, so it does not close itself when a row is chosen.
  // A screen with unsaved changes is left only after asking; a row is marked as read (`read`) once it is.
  // Answers false when the user stays.
  const go = useCallback(
    (href: string, read?: () => void): boolean => {
      if (!confirmLeave(href)) return false;
      read?.();
      setOpen(false);
      router.push(href);
      return true;
    },
    [router],
  );
  const goToNotice = useCallback(
    (id: string): boolean => {
      if (!isOpenPage(DASHBOARD)) return go(noticeHref(id));
      // It opens over the Dashboard, which is not left: a notice being written there stays, and stays guarded.
      setOpen(false);
      router.replace(noticeHref(id));
      return true;
    },
    [go, router],
  );
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // "Unread" is what still needs attention; "All" keeps the recent notices in reach after
  // they have been opened. Mentions exist here only while unread.
  const [view, setView] = useState<"unread" | "all">("unread");
  const [query, setQuery] = useState("");
  const now = Date.now();
  const notices = announcements.filter((a) => a.unread);
  const unreadMentions = allMentions.filter((m) => m.unread);
  const unreadAnswers = warehouseAnswers.filter((a) => !a.inquiry.answerSeenAt);
  const unreadDocumentAnswers = documentAnswers.filter((a) => !a.answerSeenAt);
  const documentAnswersShown = (view === "unread" ? unreadDocumentAnswers : documentAnswers).filter((a) => matchesAll(query, documentAnswerTitle(a), documentAnswerText(a), a.decidedByName));
  const unreadVerdicts = verdicts.filter((v) => v.unread);
  const verdictsShown = (view === "unread" ? unreadVerdicts : verdicts).filter((v) => matchesAll(query, verdictTitle(v), verdictText(v), v.reviewedByName));
  const unreadTracking = trackingNotices.filter((n) => n.unread);
  const unreadTrucking = truckingNotices.filter((n) => !n.read);
  const truckingShown = (view === "unread" ? unreadTrucking : truckingNotices).filter((n) => matchesAll(query, n.tripRef, n.text, n.haulierName));
  const trackingShown = (view === "unread" ? unreadTracking : trackingNotices).filter((n) => matchesAll(query, trackingTitle(n), n.text, n.by, ...(n.jobNumbers ?? [])));
  // Listed in both views: each stays until its tab is opened or its to-dos are finished.
  // Searched one by one, so a job is found by its number in a hand-over of many too.
  const coverShown = coverLines(coverNotices.filter((n) => coverLines([n]).some((l) => matchesAll(query, l.title, l.text, l.by))));
  const coverMasterJobsShown = coverMasterJobLines(coverMasterJobs.filter((n) => coverMasterJobLines([n]).some((l) => matchesAll(query, l.title, l.text, l.by))));
  const unreadOfficeAnswers = officeAnswers.filter((a) => !a.answerSeenAt);
  const officeAnswersShown = (view === "unread" ? unreadOfficeAnswers : officeAnswers).filter((a) => matchesAll(query, officeAnswerTitle(a), officeAnswerText(a), a.decidedByName));
  const unreadReleaseAnswers = releaseAnswers.filter((a) => !a.answerSeenAt);
  const releaseAnswersShown = (view === "unread" ? unreadReleaseAnswers : releaseAnswers).filter((a) => matchesAll(query, releaseAnswerTitle(a), releaseAnswerText(a), releaseAnswerBy(a).name));
  // Stays until the queues are answered, whatever the view - as the supplier invoices' line does.
  const approvalsLineShown = approvalsLine && matchesAll(query, approvalsLine.title, OPERATIONS_APPROVALS_TEXT) ? 1 : 0;
  const unreadMarginAnswers = marginAnswers.filter((a) => !a.answerSeenAt);
  const unreadSellingAnswers = sellingAnswers.filter((a) => !a.answerSeenAt);
  const unreadCreditAnswers = creditAnswers.filter((a) => !a.answerSeenAt);
  const unreadChangeAnswers = changeAnswers.filter((a) => !a.answerSeenAt);
  // "Last 7 days": everything unread, and what was read in the last 7 days (a mention: written in them).
  const viewNotices = view === "unread" ? notices : announcements.filter((a) => a.unread || keptSince(a.readAt, now));
  const viewMentions = view === "unread" ? unreadMentions : allMentions;
  const viewAnswers = view === "unread" ? unreadAnswers : warehouseAnswers;
  const listed = viewNotices.filter((a) => matchesAll(query, a.title, a.body, a.authorName, a.target));
  const mentions = viewMentions.filter((m) => matchesAll(query, m.authorName, m.message, m.ref));
  const answersShown = viewAnswers.filter((a) => matchesAll(query, answerTitle(a), answerText(a), a.quoteNumber, a.inquiry.decidedByName));
  const fxShown = fxAlerts.filter((a) => matchesAll(query, "ČNB exchange rates missing", a.reason, a.fixingDate, formatDate(a.fixingDate)));
  // A waiting question stays until someone answers it, whatever the view.
  const marginWaitingShown = marginWaiting.filter((r) => matchesAll(query, waitingTitle(r), waitingText(r)));
  const sellingWaitingShown = sellingWaiting.filter((r) => matchesAll(query, sellingWaitingTitle(r), sellingWaitingText(r)));
  const sellingAnswersShown = (view === "unread" ? unreadSellingAnswers : sellingAnswers).filter((a) => matchesAll(query, sellingAnswerTitle(a), sellingAnswerText(a), a.decidedByName));
  const creditWaitingShown = creditWaiting.filter((r) => matchesAll(query, creditWaitingTitle(r), creditWaitingText(r)));
  const creditAnswersShown = (view === "unread" ? unreadCreditAnswers : creditAnswers).filter((a) => matchesAll(query, creditAnswerTitle(a), creditAnswerText(a), a.decidedByName));
  const changeWaitingShown = changeWaiting.filter((r) => matchesAll(query, changeWaitingTitle(r), changeWaitingText(r)));
  const changeAnswersShown = (view === "unread" ? unreadChangeAnswers : changeAnswers).filter((a) => matchesAll(query, changeAnswerTitle(a), changeAnswerText(a), a.decidedByName));
  // Both stay until acted on, whatever the view: the count until the invoices are approved, a booked one until opened
  // (the server lists it only until then).
  const truckingLineShown = truckingLine && matchesAll(query, truckingLine, "Approvals") ? 1 : 0;
  const truckingNobodyShown = truckingNobodyLine && matchesAll(query, truckingNobodyLine, "Approvals") ? 1 : 0;
  const payablesWaitingShown = payablesToApprove > 0 && matchesAll(query, payablesWaitingTitle(payablesToApprove), "Accounts Payable") ? 1 : 0;
  // Stays until a manager sent them again (or dismissed them) on the record.
  const handoversShown = handoversFailed > 0 && matchesAll(query, handoversTitle(handoversFailed), "Warehouse") ? 1 : 0;
  const payablesBookedShown = payablesBooked.filter((b) => matchesAll(query, payableBookedTitle(b), payableBookedText(b), ...payableBookedFlags(b)));
  // Each stays until opened, whatever the view (the server lists it only until then).
  const receivablesShown = receivableNotices.filter((n) => matchesAll(query, receivableTitle(n), receivableText(n), "Accounts Receivable"));
  const marginAnswersShown = (view === "unread" ? unreadMarginAnswers : marginAnswers).filter((a) => matchesAll(query, marginAnswerTitle(a), marginAnswerText(a), a.decidedByName));
  const unreadSupplierAnswers = supplierAnswers.filter((a) => !a.answerSeen);
  const supplierWaitingShown = supplierWaiting.filter((a) => matchesAll(query, supplierWaitingTitle(a), supplierWaitingText(a)));
  const supplierAnswersShown = (view === "unread" ? unreadSupplierAnswers : supplierAnswers).filter((a) => matchesAll(query, supplierAnswerTitle(a), supplierAnswerText(a), a.decidedBy));

  // Announce only what arrives while the app is open, not the backlog found on load. Each kind
  // keeps its own memory of what it has seen: the two lists arrive at their own times, and the
  // first answer of either must only be remembered - not announced as news because the other
  // list got there first.
  const seenShipmentMentions = useRef<Set<string> | null>(null);
  const seenQuoteMentions = useRef<Set<string> | null>(null);
  const announceFresh = (list: BellMention[] | undefined, seen: { current: Set<string> | null }) => {
    if (!list) return;
    // Only unread ones are new: a read mention back in the list is not news.
    const fresh = seen.current ? list.filter((m) => m.unread && !seen.current!.has(m.key)) : [];
    seen.current = new Set(list.map((m) => m.key));
    for (const m of fresh) {
      toast.notify({
        title: `${m.authorName || "A colleague"} mentioned you in ${m.ref || m.place}`,
        description: m.message,
      });
    }
  };
  // The lists change only with their answers; the mapped arrays are rebuilt every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => announceFresh(shipmentMentions, seenShipmentMentions), [mentionData, toast]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => announceFresh(quoteMentions, seenQuoteMentions), [quoteMentionData, toast]);

  // Announce only answers that arrive while the app is open, not the ones waiting on load.
  const seenAnswers = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!answersLoaded) return;
    const before = seenAnswers.current;
    const fresh = before ? warehouseAnswers.filter((a) => !a.inquiry.answerSeenAt && !before.has(a.inquiry.id)) : [];
    seenAnswers.current = new Set(warehouseAnswers.map((a) => a.inquiry.id));
    for (const a of fresh) toast.notify({ title: answerTitle(a), description: answerText(a), type: a.inquiry.status === "approved" ? "info" : "warning" });
  }, [warehouseAnswers, answersLoaded, toast]);

  // The same for answers about an approved document.
  const seenDocumentAnswers = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!documentAnswersLoaded) return;
    const before = seenDocumentAnswers.current;
    const fresh = before ? documentAnswers.filter((a) => !a.answerSeenAt && !before.has(a.id)) : [];
    seenDocumentAnswers.current = new Set(documentAnswers.map((a) => a.id));
    for (const a of fresh) toast.notify({ title: documentAnswerTitle(a), description: documentAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
  }, [documentAnswers, documentAnswersLoaded, toast]);

  // The same for customs' verdicts: a document can be reviewed again, so its time counts too.
  const seenVerdicts = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!verdictsLoaded) return;
    const keyOf = (v: CustomsVerdictNotice) => `${v.id}:${v.reviewedAt}`;
    const before = seenVerdicts.current;
    const fresh = before ? verdicts.filter((v) => v.unread && !before.has(keyOf(v))) : [];
    seenVerdicts.current = new Set(verdicts.map(keyOf));
    for (const v of fresh) toast.notify({ title: verdictTitle(v), description: verdictText(v), type: v.status === "approved" ? "info" : "warning" });
  }, [verdicts, verdictsLoaded, toast]);

  // The same for a shipment's dates.
  const seenTracking = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!trackingLoaded) return;
    const keyOf = (n: TrackingBellNotice) => `${n.key}:${n.at}`;
    const before = seenTracking.current;
    const fresh = before ? trackingNotices.filter((n) => n.unread && !before.has(keyOf(n))) : [];
    seenTracking.current = new Set(trackingNotices.map(keyOf));
    // One about the master job that is open stays under the bell: popped up, it lay over the card it speaks of (MJ32).
    const open = window.location.pathname.startsWith("/master-jobs") ? new URLSearchParams(window.location.search).get("open") : null;
    for (const n of fresh) {
      if (open && n.masterJobId === open) continue;
      toast.notify({ title: trackingTitle(n), description: n.text, type: n.kind === "date_moved" ? "info" : "warning" });
    }
  }, [trackingNotices, trackingLoaded, toast]);

  // The same for a shipment the user was made to cover: by the shipment and when they were made so.
  const seenCover = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!coverLoaded) return;
    const keyOf = (n: CoverNotesNotice | CoverMasterJobNotice) => `${"shipmentId" in n ? n.shipmentId : n.masterJobId}:${n.at}`;
    const before = seenCover.current;
    const isFresh = (n: CoverNotesNotice | CoverMasterJobNotice) => !!before && !before.has(keyOf(n));
    seenCover.current = new Set([...coverNotices, ...coverMasterJobs].map(keyOf));
    for (const line of [...coverLines(coverNotices.filter(isFresh)), ...coverMasterJobLines(coverMasterJobs.filter(isFresh))]) toast.notify({ title: line.title, description: line.text, type: "info" });
  }, [coverNotices, coverMasterJobs, coverLoaded, toast]);

  // The same for answers about a Customs Office.
  const seenOfficeAnswers = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!officeAnswersLoaded) return;
    const before = seenOfficeAnswers.current;
    const fresh = before ? officeAnswers.filter((a) => !a.answerSeenAt && !before.has(a.id)) : [];
    seenOfficeAnswers.current = new Set(officeAnswers.map((a) => a.id));
    for (const a of fresh) toast.notify({ title: officeAnswerTitle(a), description: officeAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
  }, [officeAnswers, officeAnswersLoaded, toast]);

  // The same for answers about a release. Told apart by their status too: an approval already listed that a
  // manager then withdraws is news of its own.
  const seenReleaseAnswers = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!releaseAnswersLoaded) return;
    const before = seenReleaseAnswers.current;
    const key = (a: { id: string; status: string }) => `${a.id}:${a.status}`;
    const fresh = before ? releaseAnswers.filter((a) => !a.answerSeenAt && !before.has(key(a))) : [];
    seenReleaseAnswers.current = new Set(releaseAnswers.map(key));
    for (const a of fresh) toast.notify({ title: releaseAnswerTitle(a), description: releaseAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
  }, [releaseAnswers, releaseAnswersLoaded, toast]);

  // And for Trucking's: only when more wait than a moment ago, never what was found on load.
  const seenTruckingToAnswer = useRef<number | null>(null);
  useEffect(() => {
    // A queue not read this time would be missing now and "new" the next time.
    if (!truckingApprovals || Object.values(truckingApprovals.queues).includes(null)) return;
    const before = seenTruckingToAnswer.current;
    if (before !== null && truckingToAnswer > before && truckingLine) toast.notify({ title: truckingLine, description: "Waiting on Trucking → Managers", type: "warning" });
    seenTruckingToAnswer.current = truckingToAnswer;
  }, [truckingApprovals, truckingToAnswer, truckingLine, toast]);

  // The same for the operations approvals: only when more wait than a moment ago, never the backlog found on
  // load. The counts are compared only once all three queues have been read at least once: a queue that failed
  // at first and loads later adds what it always held, which is not news.
  const seenApprovalsWaiting = useRef<number | null>(null);
  useEffect(() => {
    if (!approvalsAllRead) return;
    const before = seenApprovalsWaiting.current;
    if (before !== null && approvalsWaiting > before && approvalsLine) toast.notify({ title: approvalsLine.title, description: "Waiting on Shipments → Managers", type: "warning" });
    seenApprovalsWaiting.current = approvalsWaiting;
    // The line is rebuilt every render; it changes only with the count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [approvalsWaiting, approvalsAllRead, toast]);

  // The same for margin questions arriving and answers coming back.
  const seenMargin = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!marginLoaded) return;
    const before = seenMargin.current;
    const keys = [...marginWaiting.map((r) => `w:${r.inquiry.id}`), ...marginAnswers.map((a) => `a:${a.id}`)];
    if (before) {
      for (const r of marginWaiting) if (!before.has(`w:${r.inquiry.id}`)) toast.notify({ title: waitingTitle(r), description: waitingText(r), type: "warning" });
      for (const a of marginAnswers) if (!a.answerSeenAt && !before.has(`a:${a.id}`)) toast.notify({ title: marginAnswerTitle(a), description: marginAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
    }
    seenMargin.current = new Set(keys);
  }, [marginWaiting, marginAnswers, marginLoaded, toast]);

  // The same for requests to sell below the cost.
  const seenSelling = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!sellingLoaded) return;
    const before = seenSelling.current;
    const keys = [...sellingWaiting.map((r) => `w:${r.id}`), ...sellingAnswers.map((a) => `a:${a.id}`)];
    if (before) {
      for (const r of sellingWaiting) if (!before.has(`w:${r.id}`)) toast.notify({ title: sellingWaitingTitle(r), description: sellingWaitingText(r), type: "warning" });
      for (const a of sellingAnswers) if (!a.answerSeenAt && !before.has(`a:${a.id}`)) toast.notify({ title: sellingAnswerTitle(a), description: sellingAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
    }
    seenSelling.current = new Set(keys);
  }, [sellingWaiting, sellingAnswers, sellingLoaded, toast]);

  // The same for requests to credit an invoice in part.
  const seenCredit = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!creditLoaded) return;
    const before = seenCredit.current;
    const keys = [...creditWaiting.map((r) => `w:${r.id}`), ...creditAnswers.map((a) => `a:${a.id}`)];
    if (before) {
      for (const r of creditWaiting) if (!before.has(`w:${r.id}`)) toast.notify({ title: creditWaitingTitle(r), description: creditWaitingText(r), type: "warning" });
      for (const a of creditAnswers) if (!a.answerSeenAt && !before.has(`a:${a.id}`)) toast.notify({ title: creditAnswerTitle(a), description: creditAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
    }
    seenCredit.current = new Set(keys);
  }, [creditWaiting, creditAnswers, creditLoaded, toast]);

  // The same for requests to change an invoice on its issue day.
  const seenChange = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!changeLoaded) return;
    const before = seenChange.current;
    const keys = [...changeWaiting.map((r) => `w:${r.id}`), ...changeAnswers.map((a) => `a:${a.id}`)];
    if (before) {
      for (const r of changeWaiting) if (!before.has(`w:${r.id}`)) toast.notify({ title: changeWaitingTitle(r), description: changeWaitingText(r), type: "warning" });
      for (const a of changeAnswers) if (!a.answerSeenAt && !before.has(`a:${a.id}`)) toast.notify({ title: changeAnswerTitle(a), description: changeAnswerText(a), type: a.status === "approved" ? "info" : "warning" });
    }
    seenChange.current = new Set(keys);
  }, [changeWaiting, changeAnswers, changeLoaded, toast]);

  // The same for supplier invoices: a booked one by its id; the count only when it grows, not on load. The ids are
  // kept for as long as the page is open (rememberNew): a list that comes back short once, when the server could not
  // read a job's facts, does not announce the rest again on the next poll.
  const seenPayables = useRef<{ ids: Set<string>; toApprove: number } | null>(null);
  useEffect(() => {
    if (!payablesLoaded) return;
    const before = seenPayables.current;
    const { seen, fresh } = rememberNew(before?.ids ?? null, payablesBooked.map((b) => b.invoiceId));
    if (before) {
      if (payablesToApprove > before.toApprove) toast.notify({ title: payablesWaitingTitle(payablesToApprove), description: "Waiting on Accounts Payable", type: "warning" });
      const news = new Set(fresh);
      for (const b of payablesBooked) {
        if (!news.delete(b.invoiceId)) continue;
        const flags = payableBookedFlags(b);
        toast.notify({ title: payableBookedTitle(b), description: [payableBookedText(b), ...flags].filter(Boolean).join(" · "), type: flags.length ? "warning" : "info" });
      }
    }
    seenPayables.current = { ids: seen, toApprove: payablesToApprove };
  }, [payablesToApprove, payablesBooked, payablesLoaded, toast]);

  // The same for customer invoices: a notice by its key (the invoice and the milestone), not the ones found on load.
  // Every key is kept for as long as the page is open (rememberNew): a poll that comes back empty, when the server
  // could not read the job's or the customer's facts, does not announce every old notice again on the next one.
  const seenReceivables = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!receivablesLoaded) return;
    const { seen, fresh } = rememberNew(seenReceivables.current, receivableNotices.map((n) => n.key));
    const news = new Set(fresh);
    for (const n of receivableNotices) {
      if (!news.delete(n.key)) continue;
      toast.notify({ title: receivableTitle(n), description: receivableText(n), type: n.milestone === "paid" ? "info" : "warning" });
    }
    seenReceivables.current = seen;
  }, [receivableNotices, receivablesLoaded, toast]);

  // And new suppliers waiting, and answers to the ones this user added. Every waiting one is remembered,
  // whoever the user is: the sales permissions may arrive after the list, and a manager is then not told
  // of the whole backlog as news.
  const seenSuppliers = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!suppliersLoaded) return;
    const before = seenSuppliers.current;
    const keys = [
      ...supplierApprovals.filter((a) => a.status === "pending").map((a) => `w:${a.threadId}`),
      // By thread, as asked below: a registration of a company already in the database is not its company.
      ...supplierAnswers.map((a) => `a:${a.threadId}`),
    ];
    if (before) {
      for (const a of supplierWaiting) if (!before.has(`w:${a.threadId}`)) toast.notify({ title: supplierWaitingTitle(a), description: supplierWaitingText(a), type: "warning" });
      for (const a of supplierAnswers)
        if (!a.answerSeen && !before.has(`a:${a.threadId}`)) toast.notify({ title: supplierAnswerTitle(a), description: supplierAnswerText(a), type: a.decision === "approved" ? "info" : "warning" });
    }
    seenSuppliers.current = new Set(keys);
    // The lists are filtered from the one answer; it changes only with the server's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierApprovals, suppliersLoaded, canManageSales, toast]);

  const seenFxAlerts = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!fxAlertData) return;
    const before = seenFxAlerts.current;
    const fresh = before ? fxAlertData.alerts.filter((a) => !before.has(a.id)) : [];
    seenFxAlerts.current = new Set(fxAlertData.alerts.map((a) => a.id));
    for (const a of fresh) {
      toast.notify({ title: `ČNB exchange rates missing for ${formatDate(a.fixingDate)}`, description: a.reason, type: "error" });
    }
    // The missing rates arrived: everything priced from rates (previews, queue) is stale.
    if (before && before.size > 0 && fxAlertData.alerts.length === 0) invalidateFx();
  }, [fxAlertData, toast, invalidateFx]);

  // The notices this tab has accounted for; null until the list first arrives. Only ones not
  // seen before are announced — by id and announcing, so a notice whose timestamp is older than one
  // already received still counts, and so does one everybody is asked to read again. A list that
  // failed to load at first does not replay its history as "new", nor does a board the reader has
  // just been added to: a change of their department, branch or country starts from a new baseline.
  const seenNotices = useRef<Map<string, string> | null>(null);
  const noticePopups = useRef(new Set<string>());
  const audience = viewer ? `${viewer.departmentId}|${viewer.branchId}|${viewer.country}` : "";
  const lastAudience = useRef<string | null>(null);
  useEffect(() => {
    if (!noticesLoaded) return;
    // The list changes only with the server's answer: a refresh that failed takes no pop-up away.
    for (const key of endedNoticePopups(noticePopups.current, announcements)) {
      dismiss(key);
      noticePopups.current.delete(key);
    }
    const { seen, popups, more } = newNotices(lastAudience.current === audience ? seenNotices.current : null, announcements);
    seenNotices.current = seen;
    lastAudience.current = audience;
    popups.forEach(({ notice, again }, i) => {
      const key = noticePopupKey(notice);
      noticePopups.current.add(key);
      toast.notify({
        key,
        title: `${again ? "Notice to read again" : "New notice"}: ${notice.title}`,
        description: (
          <>
            {notice.authorName} · {notice.target}
            {/* On the newest, which lies on top of the others. */}
            {more > 0 && i === popups.length - 1 && (
              <span className="mt-1 block text-slate-500">
                {more} more new notice{more === 1 ? " is" : "s are"} waiting in the bell.
              </span>
            )}
          </>
        ),
        type: NOTICE_TOAST_TYPE[notice.severity] ?? "info",
        onOpen: () => goToNotice(notice.id),
      });
    });
  }, [announcements, audience, noticesLoaded, toast, dismiss, goToNotice]);

  // The badge counts what is unread, whatever the view or the search.
  const total =
    importInstructions.length +
    agentBookings.length + agentWork.waiting.length + agentWork.acts.length + (toLookAt.count > 0 ? 1 : 0) +
    approvalChats.length +
    unreadTracking.length + unreadTrucking.length + coverLines(coverNotices).length + coverMasterJobLines(coverMasterJobs).length + unreadDocumentAnswers.length + unreadVerdicts.length + unreadOfficeAnswers.length + unreadReleaseAnswers.length + (approvalsLine ? 1 : 0) + (truckingLine ? 1 : 0) + (truckingNobodyLine ? 1 : 0) + (handoversFailed > 0 ? 1 : 0) + unreadMentions.length + notices.length + fxAlerts.length + unreadAnswers.length + marginWaiting.length + unreadMarginAnswers.length + sellingWaiting.length + unreadSellingAnswers.length + creditWaiting.length + unreadCreditAnswers.length + (payablesToApprove > 0 ? 1 : 0) + payablesBooked.length + receivableNotices.length + changeWaiting.length + unreadChangeAnswers.length + supplierWaiting.length + unreadSupplierAnswers.length;
  const openSupplierAnswer = (a: SupplierApprovalItem) => {
    go(a.quoteNumber ? `/sales/quote/${encodeURIComponent(a.quoteNumber)}` : a.decision === "approved" && a.customerId ? `/customers/${a.customerId}` : "/customers", () => {
      if (!a.answerSeen) supplierSeen.mutate([a.threadId]);
    });
  };
  const openAnswer = (a: WarehouseInquiryItem) => {
    go(quoteChatHref(a.quoteNumber), () => {
      if (!a.inquiry.answerSeenAt) answerSeen.mutate({ quoteNumber: a.quoteNumber, inquiryId: a.inquiry.id });
    });
  };
  const openDocumentAnswer = (a: DocumentChangeRequestItem) => {
    go(`/customs?open=${a.shipmentId}`, () => {
      if (!a.answerSeenAt) documentAnswerSeen.mutate(a.id);
    });
  };
  const openVerdict = (v: CustomsVerdictNotice) => {
    // A decline is an alert; an approval isn't, so it leads to the document. Seen is per shipment, so
    // an approval opened beside a new decline still leads to the decline it marks as seen.
    const declineWaits = v.status === "declined" || verdicts.some((x) => x.shipmentId === v.shipmentId && x.unread && x.status === "declined");
    go(`/shipments/${v.shipmentId}?tab=${declineWaits ? "alerts" : "documents"}`, () => {
      if (v.unread) verdictSeen.mutate(v.shipmentId);
    });
  };
  const openOfficeAnswer = (a: CustomsOfficeRequestItem) => {
    go(`/shipments/${a.shipmentId}?tab=customs`, () => {
      if (!a.answerSeenAt) officeAnswerSeen.mutate(a.id);
    });
  };
  const openReleaseAnswer = (a: ReleaseRequestItem) => {
    go(releaseRequestHref(a), () => {
      if (!a.answerSeenAt) releaseAnswerSeen.mutate(a.id);
      // The job's page shows where the request stands: read for the answer just opened, not from an older read.
      invalidateJobReleaseRequests(queryClient);
    });
  };
  const openMarginAnswer = (a: MarginInquiryItem) => {
    go(`/sales/quote/${encodeURIComponent(a.quoteNumber)}`, () => {
      if (!a.answerSeenAt) marginSeen.mutate([a.id]);
    });
  };
  const openSellingAnswer = (a: SellingAmountRequest) => {
    go(`/shipments/${a.shipmentId}?tab=costs`, () => {
      if (!a.answerSeenAt) sellingSeen.mutate([a.id]);
    });
  };
  const openCreditAnswer = (a: CreditNoteRequest) => {
    go(`/invoicing?shipment=${encodeURIComponent(a.shipmentId)}&tab=documents`, () => {
      if (!a.answerSeenAt) creditSeen.mutate([a.id]);
    });
  };
  const openChangeAnswer = (a: InvoiceChangeRequestItem) => {
    go(`/invoicing?shipment=${encodeURIComponent(a.shipmentId)}&tab=documents`, () => {
      if (!a.answerSeenAt) changeSeen.mutate([a.id]);
    });
  };
  const openCover = (line: CoverLine) => {
    // Seen here, not only once the tab opens: the shipment may open on another tab.
    go(line.href, () => markCoverRead(line));
  };
  const openPayableBooked = (b: PayableNotice) => {
    go(apInvoiceHref(b.invoiceId), () => payableSeen.mutate([b.invoiceId]));
  };
  const openReceivable = (n: ReceivableNotice) => {
    go(arInvoiceHref(n.invoiceId), () => receivableSeen.mutate([n.key]));
  };
  const rowClass = "block w-full text-left px-4 py-2.5 border-b border-slate-100 last:border-b-0 bg-white hover:bg-slate-50 cursor-pointer";
  const headingClass = `px-4 py-2 border-b border-slate-200 bg-slate-50 ${LABEL_TEXT}`;

  // The panel is drawn at the end of the page, away from the bell: opening it takes the keyboard there, and leaving it
  // (Escape, or Tab past its first or last control) closes it and gives the keyboard back to the bell.
  const handlePanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const controls = [...e.currentTarget.querySelectorAll<HTMLElement>("button:not([tabindex='-1']), input")];
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const leaves = e.key === "Tab" && (e.shiftKey ? at <= 0 : at === controls.length - 1);
    if (e.key !== "Escape" && !leaves) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    bellRef.current?.focus();
  };

  const panel = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Notifications"
      tabIndex={-1}
      onKeyDown={handlePanelKey}
      className="w-80 max-w-[calc(100vw-16px)] max-h-96 overflow-y-auto rounded-xl bg-white shadow-lg border border-slate-200 outline-none"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 bg-white">
        <span className="text-[13px] font-semibold text-slate-900">Notifications</span>
        <span className="flex rounded-md bg-slate-100 p-0.5">
          {(["unread", "all"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`px-2.5 py-0.5 rounded-md border-none text-[12px] font-medium cursor-pointer ${
                view === v ? "bg-white text-slate-900 shadow-sm" : "bg-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              {v === "unread" ? `Unread${total ? ` (${total})` : ""}` : `Last ${READ_KEEP_DAYS} days`}
            </button>
          ))}
        </span>
      </div>
      <div className="sticky top-[41px] z-10 px-3 py-2 border-b border-slate-200 bg-white">
        <Input
          size="small"
          allowClear
          prefix={<SearchOutlined className="text-slate-400" />}
          placeholder={view === "unread" ? "Search unread" : `Search the last ${READ_KEEP_DAYS} days`}
          aria-label="Search notifications"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {fxShown.length > 0 && <div className={headingClass}>Exchange rates</div>}
      {fxShown.map((a) => (
        <button key={a.id} type="button" onClick={() => go("/exchange")} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Unresolved" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">
              ČNB rates missing for {formatDate(a.fixingDate)}
            </span>
            <NoticeSeverityTag severity="critical" />
          </span>
          <span className="text-[12px] line-clamp-2 text-slate-700">{a.reason}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">System · {formatTime(a.raisedAt)}</span>
        </button>
      ))}
      {marginWaitingShown.length > 0 && <div className={headingClass}>Discounts waiting for you</div>}
      {marginWaitingShown.map((r) => (
        <button key={`w:${r.inquiry.id}`} type="button" onClick={() => go(salesManagersHref({ tab: "inquiries" }))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className={`shrink-0 w-2 h-2 rounded-full ${r.inquiry.escalated ? "bg-red-500" : "bg-amber-500"}`} />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{waitingTitle(r)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{waitingText(r)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(r.inquiry.requestedAt)}</span>
        </button>
      ))}
      {sellingWaitingShown.length > 0 && <div className={headingClass}>Selling below cost, waiting</div>}
      {sellingWaitingShown.map((r) => (
        <button key={`sw:${r.id}`} type="button" onClick={() => go(salesManagersHref({ tab: "inquiries" }))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{sellingWaitingTitle(r)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{sellingWaitingText(r)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(r.requestedAt)}</span>
        </button>
      ))}
      {sellingAnswersShown.length > 0 && <div className={headingClass}>Selling below cost, answers</div>}
      {sellingAnswersShown.map((a) => (
        <button key={`sa:${a.id}`} type="button" onClick={() => openSellingAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : a.status === "withdrawn" ? "bg-slate-400" : "bg-red-500"}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{sellingAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{sellingAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedByName || "A manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {changeWaitingShown.length > 0 && <div className={headingClass}>Invoice changes, waiting (today only)</div>}
      {changeWaitingShown.map((r) => (
        <button key={`iw:${r.id}`} type="button" onClick={() => go(salesManagersHref({ tab: "billing" }))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{changeWaitingTitle(r)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{changeWaitingText(r)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(r.requestedAt)}</span>
        </button>
      ))}
      {changeAnswersShown.length > 0 && <div className={headingClass}>Invoice changes, answers</div>}
      {changeAnswersShown.map((a) => (
        <button key={`ia:${a.id}`} type="button" onClick={() => openChangeAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${changeAnswerDot(a)}`} />}
            {/* Two lines: the approved title says what to do next ("issue it again corrected"). */}
            <span className={`min-w-0 flex-1 text-[13px] line-clamp-2 ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>
              {changeAnswerTitle(a)}
            </span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{changeAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.status === "expired" ? "Expired" : a.decidedByName || "A manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {creditWaitingShown.length > 0 && <div className={headingClass}>Partial credit notes, waiting</div>}
      {creditWaitingShown.map((r) => (
        <button key={`cw:${r.id}`} type="button" onClick={() => go(salesManagersHref({ tab: "billing" }))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{creditWaitingTitle(r)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{creditWaitingText(r)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(r.requestedAt)}</span>
        </button>
      ))}
      {creditAnswersShown.length > 0 && <div className={headingClass}>Partial credit notes, answers</div>}
      {creditAnswersShown.map((a) => (
        <button key={`ca:${a.id}`} type="button" onClick={() => openCreditAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : a.status === "withdrawn" ? "bg-slate-400" : "bg-red-500"}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{creditAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{creditAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedByName || "A manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {approvalsLineShown > 0 && approvalsLine && (
        <>
          <div className={headingClass}>Operations approvals, waiting</div>
          <button type="button" onClick={() => go(OPERATIONS_APPROVALS_HREF)} className={rowClass}>
            <span className="flex items-center gap-2">
              <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{approvalsLine.title}</span>
            </span>
            <span className="text-[12px] text-slate-700">{OPERATIONS_APPROVALS_TEXT}</span>
          </button>
        </>
      )}
      {handoversShown > 0 && (
        <>
          <div className={headingClass}>Warehouse, not handed over</div>
          <button type="button" onClick={() => go("/warehouse/managers")} className={rowClass}>
            <span className="flex items-center gap-2">
              <span role="img" aria-label="Failed" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{handoversTitle(handoversFailed)}</span>
            </span>
            <span className="text-[12px] text-slate-700">
              {[
                handovers.shipmentUpdatesFailed ? `${handovers.shipmentUpdatesFailed} to Shipments` : "",
                handovers.truckingFailed ? `${handovers.truckingFailed} to Trucking` : "",
              ]
                .filter(Boolean)
                .join(" · ")}{" "}
              — open the record and send again
            </span>
          </button>
        </>
      )}
      {payablesWaitingShown > 0 && (
        <>
          <div className={headingClass}>Supplier invoices, waiting</div>
          <button type="button" onClick={() => go("/accounts-payable?tab=to_approve")} className={rowClass}>
            <span className="flex items-center gap-2">
              <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{payablesWaitingTitle(payablesToApprove)}</span>
            </span>
            <span className="text-[12px] text-slate-700">Approve or refuse them on Accounts Payable</span>
          </button>
        </>
      )}
      {payablesBookedShown.length > 0 && <div className={headingClass}>Supplier invoices on your jobs</div>}
      {payablesBookedShown.map((b) => (
        <button key={`pb:${b.invoiceId}`} type="button" onClick={() => openPayableBooked(b)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${b.aboveEstimate || b.jobBilled ? "bg-red-500" : "bg-indigo-500"}`} />
            {/* Two lines: the supplier, the number and the jobs together are often longer than one. */}
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 line-clamp-2">{payableBookedTitle(b)}</span>
          </span>
          {(payableBookedText(b) || payableBookedFlags(b).length > 0) && (
            <span className="flex flex-wrap items-center gap-1 text-[12px] text-slate-700 tabular-nums">
              {payableBookedText(b)}
              {b.aboveEstimate && <Pill tone="amber">above estimate</Pill>}
              {b.jobBilled && <Pill tone="red">job already invoiced</Pill>}
            </span>
          )}
          <span className="block text-[11px] text-slate-400 mt-0.5">Booked · {formatTime(b.bookedAt)}</span>
        </button>
      ))}
      {receivablesShown.length > 0 && <div className={headingClass}>Customer invoices</div>}
      {receivablesShown.map((n) => (
        <button key={`ar:${n.key}`} type="button" onClick={() => openReceivable(n)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${n.milestone === "paid" ? "bg-emerald-500" : "bg-red-500"}`} />
            {/* Two lines: the number and the customer's name together are often longer than one. */}
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 line-clamp-2">{receivableTitle(n)}</span>
          </span>
          {receivableText(n) && <span className="text-[12px] text-slate-700 tabular-nums">{receivableText(n)}</span>}
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {n.why === "sales_owner" ? "Your customer" : "Your job"} · Accounts Receivable
          </span>
        </button>
      ))}
      {marginAnswersShown.length > 0 && <div className={headingClass}>Discount answers</div>}
      {marginAnswersShown.map((a) => (
        <button key={`a:${a.id}`} type="button" onClick={() => openMarginAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{marginAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{marginAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedByName || "A manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {importInstructions.length > 0 && <div className={headingClass}>Import Instructions to approve</div>}
      {importInstructions.map((w) => (
        <button key={`ii:${w.shipmentId}`} type="button" onClick={() => go(`/shipments/${w.shipmentId}?tab=warehouse`)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">Import Instructions · {w.jobNumber}</span>
          </span>
          <span className="text-[12px] text-slate-700">Completed by {w.filledBy || "the customer"} · waiting for your approval</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(w.submittedAt)}</span>
        </button>
      ))}
      {toLookAt.count > 0 && (
        <>
          <div className={headingClass}>Co-Loading sailings</div>
          <button type="button" onClick={() => go(toLookAtHref(toLookAt, canManageSales))} className={rowClass}>
            <span className="flex items-center gap-2">
              <span role="img" aria-label="Needs a look" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{toLookAtWords(toLookAt.count)}</span>
            </span>
            {toLookAt.sailings.map((s) => (
              <span key={s.sailingId} className="block text-[12px] text-slate-700 line-clamp-2">
                {[s.sailing, s.service].filter(Boolean).join(" · ")}: {s.marks.join(", ")}
              </span>
            ))}
            {toLookAt.count > toLookAt.sailings.length && <span className="block text-[11px] text-slate-400 mt-0.5">and {toLookAt.count - toLookAt.sailings.length} more</span>}
          </button>
        </>
      )}
      {agentBookings.length > 0 && <div className={headingClass}>Agent bookings to decide</div>}
      {agentBookings.map((w) => (
        <button key={`ab:${w.sailingId}`} type="button" onClick={() => go(`/co-loading/${w.serviceId}/sailings/${w.sailingId}?tab=box`)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{[w.service, w.sailing].filter(Boolean).join(" · ")}</span>
          </span>
          <span className="text-[12px] text-slate-700">
            {w.waiting} agent {w.waiting === 1 ? "booking waits" : "bookings wait"} to be accepted or refused{w.dangerous ? <span className="font-semibold text-amber-700">, {w.dangerous} with dangerous goods</span> : null}
          </span>
          <span className="block text-[11px] text-slate-400 mt-0.5">since {formatTime(w.since)}</span>
        </button>
      ))}
      {agentWork.waiting.length > 0 && <div className={headingClass}>Handling agents ask</div>}
      {agentWork.waiting.map((w) => (
        <button key={`aw:${w.serviceId}`} type="button" onClick={() => go(`/co-loading/${w.serviceId}${w.asked + w.proposals + (w.changes ?? 0) > 0 ? "" : "?tab=agent"}`)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{w.service}</span>
          </span>
          <span className="text-[12px] text-slate-700">
            {[w.asked > 0 ? `${w.asked} ${w.asked === 1 ? "booking" : "bookings"}` : "", w.proposals > 0 ? `${w.proposals} proposed ${w.proposals === 1 ? "box" : "boxes"}` : "", w.changes ? `${w.changes} ${w.changes === 1 ? "change" : "changes"} of a booking` : "", w.charges ? `${w.charges} ${w.charges === 1 ? "charge" : "charges"}` : "", w.files ? `${w.files} ${w.files === 1 ? "file" : "files"}` : ""].filter(Boolean).join(", ")} to answer{w.dangerous ? <span className="font-semibold text-amber-700">, {w.dangerous} with dangerous goods</span> : null}
          </span>
          <span className="block text-[11px] text-slate-400 mt-0.5">since {formatTime(w.since)}</span>
        </button>
      ))}
      {agentWork.acts.length > 0 && <div className={headingClass}>Done by handling agents</div>}
      {agentWork.acts.map((a) => (
        <button key={`aa:${a.id}`} type="button" onClick={() => go(a.sailingId ? `/co-loading/${a.serviceId}/sailings/${a.sailingId}?tab=box` : `/co-loading/${a.serviceId}`, () => agentWork.seen.mutate(agentWork.acts.filter((x) => x.serviceId === a.serviceId && x.sailingId === a.sailingId).map((x) => x.id)))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.dangerous ? "bg-amber-500" : "bg-indigo-500"}`} />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{[a.service, a.sailing].filter(Boolean).join(" · ")}</span>
          </span>
          {a.dangerous && <span className="block text-[11px] font-semibold text-amber-700">Dangerous goods</span>}
          <span className="text-[12px] text-slate-700 line-clamp-3">{a.text}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.byName || "The agent"} · {formatTime(a.at)}
          </span>
        </button>
      ))}
      {approvalChats.length > 0 && <div className={headingClass}>Company approval chats</div>}
      {approvalChats.map((c) => (
        <button
          key={`ac:${c.threadId}`}
          type="button"
          onClick={() => {
            setOpen(false);
            setApprovalChat(c.threadId);
          }}
          className={rowClass}
        >
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Unread" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">Chat · {c.companyName}</span>
          </span>
          <span className="text-[12px] text-slate-700">{c.unread ? `${c.unread} new ${c.unread === 1 ? "message" : "messages"}` : "You were added to this chat"}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(c.latestAt)}</span>
        </button>
      ))}
      {supplierWaitingShown.length > 0 && <div className={headingClass}>Companies waiting for approval</div>}
      {supplierWaitingShown.map((a) => (
        <button key={`sw:${a.threadId}`} type="button" onClick={() => go(salesManagersHref({ tab: "approvals" }))} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{supplierWaitingTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{supplierWaitingText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{a.requestedAt ? formatTime(a.requestedAt) : ""}</span>
        </button>
      ))}
      {supplierAnswersShown.length > 0 && <div className={headingClass}>Company answers</div>}
      {supplierAnswersShown.map((a) => (
        <button key={`sa:${a.threadId}`} type="button" onClick={() => openSupplierAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeen && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.decision === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeen ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{supplierAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{supplierAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedBy || "A manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {answersShown.length > 0 && <div className={headingClass}>Warehouse answers</div>}
      {answersShown.map((a) => (
        <button key={a.inquiry.id} type="button" onClick={() => openAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.inquiry.answerSeenAt && (
              <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.inquiry.status === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />
            )}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.inquiry.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{answerTitle(a)}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-slate-500">{a.quoteNumber}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{answerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.inquiry.decidedByName || "Warehouse"} · {a.inquiry.decidedAt ? formatTime(a.inquiry.decidedAt) : ""}
          </span>
        </button>
      ))}
      {documentAnswersShown.length > 0 && <div className={headingClass}>Document change answers</div>}
      {documentAnswersShown.map((a) => (
        <button key={a.id} type="button" onClick={() => openDocumentAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && (
              <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />
            )}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{documentAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{documentAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedByName || "Manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {trackingShown.length > 0 && <div className={headingClass}>Tracking</div>}
      {trackingShown.map((n) => (
        <button
          key={n.key}
          type="button"
          onClick={() => {
            // Read here, not only once the tab opens: the shipment may open on another tab.
            // A line about several shipments of a master job opens the master job.
            go(n.masterJobId ? `/master-jobs?open=${n.masterJobId}&tab=tracking` : `/shipments/${n.shipmentId}?tab=tracking`, () => {
              if (n.unread) markTrackingRead(n.shipmentIds);
            });
          }}
          className={rowClass}
        >
          <span className="flex items-center gap-2">
            {n.unread && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${TRACKING_DOT[n.kind]}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${n.unread ? "font-semibold text-slate-900" : "font-medium text-slate-500"}`}>{trackingTitle(n)}</span>
          </span>
          {/* not cut: a shipment has four dates at most, and the last one moved is news too */}
          <span className="block text-[12px] text-slate-700">{n.text}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {[n.by, formatTime(n.at)].filter(Boolean).join(" · ")}
          </span>
        </button>
      ))}
      {truckingShown.length + truckingLineShown + truckingNobodyShown > 0 && <div className={headingClass}>Trucking</div>}
      {truckingLineShown > 0 && (
        <button type="button" onClick={() => go(TRUCKING_APPROVALS_HREF)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Waiting" className="shrink-0 w-2 h-2 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{truckingLine}</span>
          </span>
          <span className="text-[12px] text-slate-700">{truckingLine === TRUCKING_APPROVALS_UNREAD ? "Trucking → Managers → Approvals says what waits" : "Answer them on Trucking → Managers → Approvals"}</span>
        </button>
      )}
      {truckingNobodyShown > 0 && (
        <button type="button" onClick={() => go(TRUCKING_APPROVALS_HREF)} className={rowClass}>
          <span className="flex items-center gap-2">
            <span role="img" aria-label="Urgent" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />
            <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{truckingNobodyLine}</span>
          </span>
          <span className="text-[12px] text-slate-700">Every manager at work is barred: make one more user a manager, or it waits for one to come back</span>
        </button>
      )}
      {truckingShown.map((n) => (
        <button
          key={n.id}
          type="button"
          onClick={() => {
            // FTL: the consignment, where the haulier is swapped; an LTL run: its trip.
            go(n.href ?? (n.consignmentId ? consignmentHref(n.consignmentId) : truckingTripHref(n.tripId)), () => {
              if (!n.read) markTruckingRead([n.id]);
            });
          }}
          className={rowClass}
        >
          <span className="flex items-center gap-2">
            {!n.read && <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${n.urgent ? "bg-red-500" : "bg-amber-500"}`} />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${n.read ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>
              {truckingBellTitle(n.kind, n.tripRef)}
            </span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{n.text}</span>
          {/* A contract list ending has no moment of its own: its end date is in the text (Test Council S12-07). */}
          <span className="block text-[11px] text-slate-400 mt-0.5">{[n.haulierName, n.kind === "SELL_LIST_ENDING" ? "" : formatTime(n.at)].filter(Boolean).join(" · ")}</span>
        </button>
      ))}
      {[...coverShown, ...coverMasterJobsShown].map((n, i) => (
        <Fragment key={`cover:${n.key}`}>
          {i === 0 && coverShown.length > 0 && <div className={headingClass}>Shipments you now cover</div>}
          {i === coverShown.length && <div className={headingClass}>Master jobs you now cover</div>}
          <button type="button" onClick={() => openCover(n)} className={rowClass}>
            <span className="flex items-center gap-2">
              <span role="img" aria-label="Unread" className="shrink-0 w-2 h-2 rounded-full bg-indigo-500" />
              <span className="min-w-0 flex-1 text-[13px] font-semibold text-slate-900 truncate">{n.title}</span>
            </span>
            <span className="text-[12px] text-slate-700 line-clamp-2">{n.text}</span>
            <span className="block text-[11px] text-slate-400 mt-0.5">{[n.by, formatTime(n.at)].filter(Boolean).join(" · ")}</span>
          </button>
        </Fragment>
      ))}
      {verdictsShown.length > 0 && <div className={headingClass}>Customs</div>}
      {verdictsShown.map((v) => (
        <button key={`${v.id}:${v.reviewedAt}`} type="button" onClick={() => openVerdict(v)} className={rowClass}>
          <span className="flex items-center gap-2">
            {v.unread && (
              <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${v.status === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />
            )}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${v.unread ? "font-semibold text-slate-900" : "font-medium text-slate-500"}`}>{verdictTitle(v)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{verdictText(v)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {v.reviewedByName || "Customs"} · {formatTime(v.reviewedAt)}
          </span>
        </button>
      ))}
      {officeAnswersShown.length > 0 && <div className={headingClass}>Customs Office answers</div>}
      {officeAnswersShown.map((a) => (
        <button key={a.id} type="button" onClick={() => openOfficeAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && (
              <span role="img" aria-label="Unread" className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : "bg-red-500"}`} />
            )}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{officeAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{officeAnswerText(a)}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.decidedByName || "Manager"} · {a.decidedAt ? formatTime(a.decidedAt) : ""}
          </span>
        </button>
      ))}
      {releaseAnswersShown.length > 0 && <div className={headingClass}>Release answers</div>}
      {releaseAnswersShown.map((a) => (
        <button key={`rr:${a.id}`} type="button" onClick={() => openReleaseAnswer(a)} className={rowClass}>
          <span className="flex items-center gap-2">
            {!a.answerSeenAt && (
              <span
                role="img"
                aria-label="Unread"
                className={`shrink-0 w-2 h-2 rounded-full ${a.status === "approved" ? "bg-emerald-500" : isWithdrawnApproval(a) ? "bg-amber-500" : "bg-red-500"}`}
              />
            )}
            {/* Two lines: an approval that can be used says what to do next ("release it now (valid until …)"). */}
            <span className={`min-w-0 flex-1 text-[13px] line-clamp-2 ${a.answerSeenAt ? "font-medium text-slate-500" : "font-semibold text-slate-900"}`}>{releaseAnswerTitle(a)}</span>
          </span>
          <span className="text-[12px] text-slate-700 line-clamp-2">{releaseAnswerText(a)}</span>
          {/* An approval withdrawn: by whom and when it was withdrawn, not who approved it. */}
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {(({ name, at }) => `${name} · ${at ? formatTime(at) : ""}`)(releaseAnswerBy(a))}
          </span>
        </button>
      ))}
      {/* Every list shown above counts, the company approval chats and Import Instructions too (CDB#26). */}
      {importInstructions.length + agentBookings.length + agentWork.waiting.length + agentWork.acts.length + toLookAt.count + approvalChats.length + trackingShown.length + truckingShown.length + coverShown.length + coverMasterJobsShown.length + documentAnswersShown.length + verdictsShown.length + officeAnswersShown.length + releaseAnswersShown.length + approvalsLineShown + truckingLineShown + truckingNobodyShown + listed.length + mentions.length + fxShown.length + answersShown.length + marginWaitingShown.length + marginAnswersShown.length + sellingWaitingShown.length + sellingAnswersShown.length + creditWaitingShown.length + creditAnswersShown.length + handoversShown + payablesWaitingShown + payablesBookedShown.length + receivablesShown.length + changeWaitingShown.length + changeAnswersShown.length + supplierWaitingShown.length + supplierAnswersShown.length === 0 && !noticesFailed && (
        <p className={`px-4 py-6 text-center ${HINT}`}>
          {query.trim() ? `Nothing matches “${query.trim()}”.` : view === "unread" ? "Nothing new." : `Nothing in the last ${READ_KEEP_DAYS} days.`}
        </p>
      )}
      {(listed.length > 0 || noticesFailed) && <div className={headingClass}>Noticeboard</div>}
      {/* Whatever the view or the search: nobody knows what an unread list holds. */}
      {noticesFailed && (
        <div className="px-4 py-2.5 border-b border-slate-100 last:border-b-0">
          <LoadFailed what="the noticeboard" error={failure} onRetry={reloadNotices} />
        </div>
      )}
      {listed.map((a) => (
        <button key={a.id} type="button" onClick={() => goToNotice(a.id)} className={rowClass}>
          <span className="flex items-center gap-2">
            {a.unread && <span role="img" aria-label="Unread" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${a.unread ? "font-semibold text-slate-900" : "font-medium text-slate-500"}`}>
              {a.title}
            </span>
            <NoticeSeverityTag severity={a.severity} />
          </span>
          {a.body && <span className={`text-[12px] line-clamp-2 ${a.unread ? "text-slate-700" : "text-slate-400"}`}>{a.body}</span>}
          <span className="block text-[11px] text-slate-400 mt-0.5">
            {a.authorName} · {a.target} · {formatNoticeTime(a.createdAt)}
          </span>
        </button>
      ))}
      {mentions.length > 0 && <div className={headingClass}>Mentions</div>}
      {mentions.map((m) => (
        <button key={m.key} type="button" onClick={() => go(m.href)} className={rowClass}>
          <span className="flex items-center justify-between gap-2">
            {m.unread && <span role="img" aria-label="Unread" className="shrink-0 w-2 h-2 rounded-full bg-red-500" />}
            <span className={`min-w-0 flex-1 text-[13px] truncate ${m.unread ? "font-semibold text-slate-900" : "font-medium text-slate-500"}`}>{m.authorName || "Unknown"}</span>
            <span className="shrink-0 text-[11px] tabular-nums text-slate-500">{m.ref}</span>
          </span>
          <span className={`text-[12px] line-clamp-2 ${m.unread ? "text-slate-700" : "text-slate-400"}`}>{m.message}</span>
          <span className="block text-[11px] text-slate-400 mt-0.5">{formatTime(m.createdAt)}</span>
        </button>
      ))}
    </div>
  );

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          // It opens on everything unread: an old search would hide what the number on the bell counts. Cleared
          // here, not on closing, so the list does not change while the panel fades out.
          if (next) {
            setView("unread");
            setQuery("");
          }
          setOpen(next);
        }}
        afterOpenChange={(isOpen) => isOpen && panelRef.current?.focus()}
        trigger="click"
        // Only a centred popover is moved back into the window when it does not fit beside the bell (antd): on a phone.
        placement="bottom"
        arrow={false}
        // Over the messages that stay (antd: 2010 and 2050): opened, the panel is what is read.
        zIndex={2060}
        destroyOnHidden
        classNames={{ body: "!p-0 !bg-transparent !shadow-none" }}
        content={panel}
      >
        <button
          ref={bellRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={["Notifications", total ? `${total} unread` : "", noticesFailed ? "the noticeboard could not be loaded" : ""].filter(Boolean).join(" — ")}
          className={`${ICON_BTN_GHOST} !w-9 !h-9`}
        >
          {/* Without the noticeboard the number is only a part: "3+", and "!" in place of none. */}
          <Badge count={noticesFailed ? (total ? `${total}+` : "!") : total} title={noticesFailed ? "The noticeboard could not be loaded" : undefined} size="small" color="red">
            <BellOutlined className="text-[18px]" />
          </Badge>
        </button>
      </Popover>
      <ApprovalChatDrawer threadId={approvalChat} onClose={() => setApprovalChat(null)} />
    </>
  );
}

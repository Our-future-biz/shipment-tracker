import type { TruckingAuditKey } from "@/hooks/useTruckingManagersAudit";

// The audit line of Trucking → Managers (Council Outlay 16, step 7). What each figure counts is the server's to say
// (apps/api trucking/repositories/event.repository AUDIT); this names it.

export const AUDIT_LABELS: Record<TruckingAuditKey, string> = {
  margin_approved: "Margins approved below the floor",
  margin_refused: "Margins refused, not at this price",
  cover_released: "Goods released above a haulier's cover",
  price_after_order: "Buy prices changed after the order",
  sanctions_override: "Stamped despite a sanctions match",
  blocked_override: "Stamped for a blocked haulier that had not confirmed",
  papers_override: "Confirmed or loaded although the haulier's papers ended",
  stamp_voided: "Stamps voided",
  pod_without_file: "PODs received without a file",
  pod_over_remarks: "PODs called clean over the haulier's remarks",
  pod_replaced: "PODs replaced",
  return_undone: "Returns to the sender undone",
  notice_cleared: "Notices cleared",
  invoice_approved: "Haulier invoices approved by a manager",
  invoice_auto_approved: "Haulier invoices the app approved by itself",
  invoice_rejected: "Haulier invoices rejected",
  paid_although: "Haulier invoices paid despite a warning",
  payment_taken_back: "Payments taken back",
  pohoda_by_hand: "Pohoda marked by hand",
  month_closed: "Internal months closed",
  haulier_approved: "Hauliers approved",
  haulier_blocked: "Hauliers blocked",
  haulier_unblocked: "Hauliers unblocked",
  tariff_activated: "Tariff prices activated or changed",
  tariff_discarded: "Tariff drafts discarded",
  settings_changed: "Settings or fuel index changed",
};

/** A figure's name; one a newer server counts is shown by its key, made readable. */
export const auditLabel = (key: string): string => (AUDIT_LABELS as Record<string, string>)[key] ?? key.replace(/_+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** Under the dialog's title: how many rows, and that only the newest are listed when there were more. */
export const auditNote = ({ rows, capped }: { rows: readonly unknown[]; capped: boolean }): string =>
  capped ? `The newest ${rows.length} are listed: there were more` : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`;

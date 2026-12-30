import type { MasterJobItem } from "@/hooks/useMasterJobs";

// The window of a new master job (Council Outlay 17, S5). Pure.

export interface NewMasterJobForm {
  freightMode: string;
  tradeDirection: string;
  loadType: string;
  shippingLine: string;
  pol: string;
  pod: string;
  /** A user's e-mail, "" for nobody. */
  personInCharge: string;
}

/** What a copy takes beside the window's own fields. Never a date, a B/L, a booking or other reference, a vessel, the parties, the totals or the houses. */
export const COPIED_FIELDS = ["hub", "destination", "serviceName", "equipment", "releaseDepot", "redeliveryDepot"] as const;

/** The window as it opens: empty, or with what is copied from `from`; handled by whoever makes it (D9). */
export const newMasterJobForm = (from: MasterJobItem | null, me: string): NewMasterJobForm => ({
  freightMode: from?.freightMode ?? "",
  tradeDirection: from?.tradeDirection ?? "",
  loadType: from?.loadType ?? "",
  shippingLine: from?.shippingLine ?? "",
  pol: from?.pol ?? "",
  pod: from?.pod ?? "",
  personInCharge: me,
});

/** What is sent: the filled-in fields. Handled By goes in any case: left empty it means nobody. */
export function newMasterJobRequest(form: NewMasterJobForm, from: MasterJobItem | null): Partial<NewMasterJobForm> & Partial<Record<(typeof COPIED_FIELDS)[number], string>> {
  const copied = from ? COPIED_FIELDS.map((key) => [key, from[key]] as const) : [];
  const filled = [...Object.entries(form), ...copied].map(([key, value]) => [key, value.trim()] as const).filter(([key, value]) => value || key === "personInCharge");
  return Object.fromEntries(filled);
}

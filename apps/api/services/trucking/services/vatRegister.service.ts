import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { Actor } from "../../../lib/rbac";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { requireManager } from "../lib/roles";
import { truckingOpen } from "../lib/switchOver";
import { businessDay } from "../../../lib/businessDate";
import { truckingSwitchService } from "./truckingSwitch.service";
import type { CallAs } from "./transportOrder.service";

// The Czech VAT register read automatically for hauliers (Owl Council 3, D14 (b)): the Customer Database reads it
// and writes the result as a save of the haulier's terms, which reach Trucking's copy the usual way. Asked at an
// invoice's approval, before a payment is noted, once a day for every haulier we owe, and by a manager's
// "Check the VAT register". The approval and the payment go on by the manual rule when the register is out of
// reach (a check of the last 7 days is still needed).

export const NOT_REACHED = "the automatic check could not reach the VAT register just now";

/** What the Customer Database's check found for one haulier (its result and the day written; null = nothing was written). */
type RegisterCheck = Awaited<ReturnType<typeof customers._internalVatRegisterCheck>>["checks"][number];

/** The Customer Database takes at most this many suppliers in one check (Test Council S7-18). */
export const VAT_CHECK_BATCH = 500;

/** Reads the register for these hauliers, in batches; null (logged) when it could not be read - never throws. */
async function readHaulierVat(haulierIds: string[], as?: CallAs): Promise<RegisterCheck[] | null> {
  const ids = [...new Set(haulierIds)];
  if (!ids.length) return [];
  const out: RegisterCheck[] = [];
  try {
    for (let i = 0; i < ids.length; i += VAT_CHECK_BATCH) {
      const { checks } = await customers._internalVatRegisterCheck({ customerIds: ids.slice(i, i + VAT_CHECK_BATCH) }, as ? { authData: as } : undefined);
      out.push(...(checks ?? []));
    }
    return out;
  } catch (err) {
    log.warn(err, "trucking: the VAT register check did not run", { hauliers: ids.length });
    return null;
  }
}

/** Reads the register for these hauliers; false (logged) when it could not be read - never throws. */
export async function refreshHaulierVat(haulierIds: string[], as?: CallAs): Promise<boolean> {
  return (await readHaulierVat(haulierIds, as)) !== null;
}

/** What "Check the VAT register now" did, in words for the button's answer (Test Council S7-09). */
export interface VatCheckOutcome {
  /** True when the register was read and the result written: the check date moved */
  checked: boolean;
  message: string;
}

/** The outcome of one haulier's check as the manager is told it: "checked" only when something was written. */
export function vatCheckOutcome(check: Pick<RegisterCheck, "result" | "checkedOn"> | undefined): VatCheckOutcome {
  if (!check) return { checked: false, message: "Nothing was checked: the haulier is not a supplier in the Customer Database" };
  switch (check.result) {
    case "no_czech_dic":
      return { checked: false, message: "Nothing was checked: the haulier has no Czech VAT id (DIČ starting with CZ) in the Customer Database, and only Czech VAT payers are in the register" };
    case "terms_not_set":
      return { checked: false, message: "Nothing was written: the haulier's terms are in Trucking only — save them in the Customer Database (Supplier terms) first, then check again" };
    case "not_found":
      return check.checkedOn
        ? { checked: true, message: "VAT register checked: the register does not know this VAT id as a VAT payer; the accounts on file were kept" }
        : { checked: false, message: "Nothing was written: the register's answer did not name this VAT id — check the DIČ in the Customer Database, or check the register by hand" };
    case "unreliable":
      return { checked: !!check.checkedOn, message: "VAT register checked: the haulier is listed as an UNRELIABLE VAT payer — its invoices are blocked" };
    default:
      return { checked: !!check.checkedOn, message: "VAT register checked: a reliable VAT payer; its published accounts are on the list" };
  }
}

/**
 * A manager's "Check the VAT register" on a haulier's page: refused as unavailable when the register cannot be read;
 * answers what was done - "checked" was said also when nothing was checked or written (Test Council S7-09).
 */
export async function checkHaulierVatNow(actor: Actor, haulierId: string): Promise<VatCheckOutcome> {
  requireManager(actor.role, "check the VAT register");
  const checks = await readHaulierVat([haulierId]);
  if (!checks) throw APIError.unavailable(`The check did not run: ${NOT_REACHED}. Try again in a moment, or check it by hand`);
  return vatCheckOutcome(checks.find((c) => c.customerId === haulierId));
}

/**
 * The daily run: every company's hauliers with an invoice open or approved and not paid, as the company's service user.
 * Only for a company whose Trucking switch is on (Test Council S7-24): the run rewrites the suppliers' VAT flags and
 * bank-account lists in the Customer Database, which Accounts Payable pays from too - never for a company that only has
 * test invoices in Trucking. One company that fails (its service user cannot be read) no longer stops the companies
 * after it (S7-18).
 */
export async function dailyVatCheck(): Promise<{ companies: number; hauliers: number; failed: number; skipped: number }> {
  const owed = await haulierInvoiceRepository.hauliersOwed();
  const today = businessDay(new Date());
  let failed = 0;
  let skipped = 0;
  let hauliers = 0;
  for (const [companyId, ids] of owed) {
    try {
      if (!truckingOpen(await truckingSwitchService.of(companyId), today)) {
        skipped++;
        continue;
      }
      hauliers += ids.length;
      if (!(await refreshHaulierVat(ids, await serviceActor(companyId)))) failed++;
    } catch (err) {
      log.warn(err, "trucking: the daily VAT register check failed for a company", { companyId });
      failed++;
    }
  }
  return { companies: owed.size - skipped, hauliers, failed, skipped };
}

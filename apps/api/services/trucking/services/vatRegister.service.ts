import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import type { Actor } from "../../../lib/rbac";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { requireManager } from "../lib/roles";
import type { CallAs } from "./transportOrder.service";

// The Czech VAT register read automatically for hauliers (Owl Council 3, D14 (b)): the Customer Database reads it
// and writes the result as a save of the haulier's terms, which reach Trucking's copy the usual way. Asked at an
// invoice's approval, before a payment is noted, once a day for every haulier we owe, and by a manager's
// "Check the VAT register". The approval and the payment go on by the manual rule when the register is out of
// reach (a check of the last 7 days is still needed).

export const NOT_REACHED = "the automatic check could not reach the VAT register just now";

/** Reads the register for these hauliers; false (logged) when it could not be read - never throws. */
export async function refreshHaulierVat(haulierIds: string[], as?: CallAs): Promise<boolean> {
  const ids = [...new Set(haulierIds)];
  if (!ids.length) return true;
  try {
    await customers._internalVatRegisterCheck({ customerIds: ids }, as ? { authData: as } : undefined);
    return true;
  } catch (err) {
    log.warn(err, "trucking: the VAT register check did not run", { hauliers: ids.length });
    return false;
  }
}

/** A manager's "Check the VAT register" on a haulier's page: refused as unavailable when the register cannot be read. */
export async function checkHaulierVatNow(actor: Actor, haulierId: string): Promise<void> {
  requireManager(actor.role, "check the VAT register");
  if (!(await refreshHaulierVat([haulierId]))) throw APIError.unavailable(`The check did not run: ${NOT_REACHED}. Try again in a moment, or check it by hand`);
}

/** The daily run: every company's hauliers with an invoice open or approved and not paid, as the company's service user. */
export async function dailyVatCheck(): Promise<{ companies: number; hauliers: number; failed: number }> {
  const owed = await haulierInvoiceRepository.hauliersOwed();
  let failed = 0;
  for (const [companyId, ids] of owed) {
    if (!(await refreshHaulierVat(ids, await serviceActor(companyId)))) failed++;
  }
  return { companies: owed.size, hauliers: [...owed.values()].reduce((n, ids) => n + ids.length, 0), failed };
}

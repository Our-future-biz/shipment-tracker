import type { HaulierDetail } from "@/hooks/useTrucking";
import { formatDate } from "@/lib/date";

type BankChange = Pick<HaulierDetail["profile"], "bankAccountsChangedAt" | "bankAccountsChangedBy" | "bankAccountsChangedByUserId" | "bankChangeHoldUntil">;

/**
 * Why an invoice entered now will not approve itself after the haulier's bank-account change, in the server's words
 * (autoApprovalHolds): the change is less than 30 days old, or the user entering it is the one who made it. Said in the
 * entry form before the save, not only on the saved invoice (mock test TRC-2795). `now` in milliseconds.
 */
export function bankHoldWarnings(p: BankChange | null | undefined, userId: string | null | undefined, now: number): string[] {
  if (!p?.bankAccountsChangedAt) return [];
  const out: string[] = [];
  if (p.bankChangeHoldUntil && Date.parse(p.bankChangeHoldUntil) > now) {
    const who = p.bankAccountsChangedBy ? ` by ${p.bankAccountsChangedBy}` : "";
    out.push(`The haulier's bank accounts were changed${who} on ${formatDate(p.bankAccountsChangedAt)}, less than 30 days ago: a manager must approve the payment`);
  }
  if (userId && p.bankAccountsChangedByUserId === userId) {
    out.push("You last changed the haulier's bank accounts and are entering this invoice: a manager must approve the payment");
  }
  return out;
}

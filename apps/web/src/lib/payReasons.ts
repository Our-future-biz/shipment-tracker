import { ErrCode, isAPIError } from "@/lib/api/client";

/**
 * Why the server refused to note a haulier's payment (its details' payReasons: the VAT register check, the haulier's
 * VAT status or account, another amount than the invoices); null when it refused for something else. Shared by the
 * haulier invoice's page and the bank statements.
 */
export function payReasonsOf(err: unknown): string[] | null {
  if (!isAPIError(err) || err.code !== ErrCode.FailedPrecondition) return null;
  const reasons: unknown = err.details?.payReasons;
  return Array.isArray(reasons) && reasons.length && reasons.every((r) => typeof r === "string") ? (reasons as string[]) : null;
}

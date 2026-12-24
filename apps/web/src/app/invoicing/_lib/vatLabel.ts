import type { interfaces } from "@/lib/api/client";

/** What each VAT code means on the invoice; NP is set automatically for a non-VAT-payer. */
export const VAT_LABEL: Record<interfaces.VatCode, string> = {
  Z69: "0 % §69",
  S21: "21 %",
  RC: "Reverse charge",
  OUT: "Outside VAT",
  NP: "Not VAT payer",
};

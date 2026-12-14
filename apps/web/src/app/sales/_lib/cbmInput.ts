import { decimalInputText } from "@/lib/money";

/**
 * What the quote's own Volume field (cbm) reads in the typed text, as text in the form antd's
 * InputNumber parses. Cubic metres are written with decimals, often three of them, so a lone comma
 * is always the decimal mark there: "3,456" is 3.456 cbm, never 3,456 cbm - as an imported inquiry
 * reads a volume (parseInquiry readNumber). The money fields read "3,456" as thousands, which put a
 * shipment a thousand times too big on the quote and its W/M price with it (SAL-0674). Anything
 * else is read as every other decimal field reads it (decimalInputText): "1,250.5", "12 500", "2,5".
 */
export function cbmInputText(text: string | undefined): string {
  const cleaned = (text ?? "").replace(/[^\d.,-]+/g, "");
  if (/^\d*,\d+$/.test(cleaned)) return cleaned.replace(",", ".");
  return decimalInputText(text, 0);
}

// For antd InputNumber's `parser` (typed as the value, but the component parses the returned text itself).
export const cbmInputParser = (text: string | undefined) => cbmInputText(text) as unknown as number;

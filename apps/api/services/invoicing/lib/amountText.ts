/**
 * An amount in the words the server answers with: "12,100.00 CZK", as the screens write it (thousands grouped, two
 * decimals), so a refusal and the form beside it read the same.
 */
export function amountText(amount: number, currency: string): string {
  const cents = Math.round((Number.isFinite(amount) ? amount : 0) * 100);
  const [int = "0", dec = "00"] = (Math.abs(cents) / 100).toFixed(2).split(".");
  return `${cents < 0 ? "-" : ""}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${dec} ${currency}`;
}

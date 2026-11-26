// A container number as the app compares and checks it (ISO 6346: 4 letters + 7 digits, the last
// one a check digit worked out from the rest). The web's twin is apps/web/src/lib/container.ts.
// Pure.

/** Uppercase, with no spaces, hyphens or other separators: "msku 611 902-7" → "MSKU6119027". */
export function normalizeContainerNumber(raw?: string | null): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// ISO 6346 values of the owner code's letters: A is 10, and every multiple of 11 is skipped.
const LETTER_VALUES: Record<string, number> = {};
{
  let next = 10;
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (next % 11 === 0) next += 1;
    LETTER_VALUES[letter] = next;
    next += 1;
  }
}

/**
 * How a number stands as a container number: "ok" - 4 letters and 7 digits with the check digit ISO
 * 6346 works out; "check_digit" - that shape, and the last digit is another (a typing mistake
 * usually breaks it); "not_iso" - another shape (a shipper's own box, a number typed in part).
 */
export type ContainerNumberCheck = "ok" | "check_digit" | "not_iso";

export function containerNumberCheck(raw?: string | null): ContainerNumberCheck {
  const n = normalizeContainerNumber(raw);
  if (!/^[A-Z]{4}[0-9]{7}$/.test(n)) return "not_iso";
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (LETTER_VALUES[n[i]!] ?? Number(n[i])) * 2 ** i;
  return (sum % 11) % 10 === Number(n[10]) ? "ok" : "check_digit";
}

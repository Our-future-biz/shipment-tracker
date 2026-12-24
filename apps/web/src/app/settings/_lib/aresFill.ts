import type { interfaces } from "@/lib/api/client";
import { formatDate } from "@/lib/date";

/** What the form holds before the look-up. */
interface FormBefore {
  vatPayer: boolean;
  registerEntry: string;
  /** The company in the form is the one looked up, so its commercial register entry is this company's. */
  sameCompany: boolean;
}

/**
 * What a look-up in ARES puts into the form, and what is said about it; `warn` when something needs a look before
 * saving. The commercial register entry is replaced too - one left over from another company would be wrong on the
 * invoice - unless the register did not answer: then the same company keeps the entry it has.
 */
export function aresFill(a: interfaces.AresResult, before: FormBefore) {
  const registerEntry = a.registerUnavailable && before.sameCompany ? before.registerEntry : a.registerEntry;
  const warnings: string[] = [];
  if (a.dissolvedOn) warnings.push(`This company ceased to exist on ${formatDate(a.dissolvedOn)}.`);
  else if (/v\s+likvidaci/i.test(a.companyName)) warnings.push("This company is in liquidation.");
  if (before.vatPayer && !a.vatPayer) warnings.push("ARES does not list it as a VAT payer, so VAT payer was switched off.");
  if (a.registerUnavailable) {
    warnings.push(`The commercial register did not answer: ${registerEntry ? "the entry was left as it was" : "look the company up again, or add the entry by hand"}.`);
  }
  const noEntry = !a.registerEntry && !a.registerUnavailable;
  return {
    values: {
      ico: a.ico,
      companyName: a.companyName,
      street: a.street,
      city: a.postalCity,
      postalCode: a.postalCode,
      country: a.country || "CZ",
      dic: a.dic,
      vatPayer: a.vatPayer,
      registerEntry,
    },
    message: [
      noEntry
        ? `Filled from ARES: ${a.companyName} — no commercial register entry in ARES, add it by hand if you have one.`
        : `Filled from ARES: ${a.companyName} — check the details and save.`,
      ...warnings,
    ].join(" "),
    warn: warnings.length > 0,
  };
}

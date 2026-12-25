import { resolveCountryCode } from "../../../lib/geo/format";

/**
 * The code of the country a branch is in. A branch saved before countries had codes has only the country's name:
 * it is read from that, so everything that asks where a branch is (who a notice reaches, what may be chosen
 * together, what a move changes) gets one answer.
 */
export const branchCountryCode = (branch: { country?: string | null; countryCode: string | null }): string | null =>
  branch.countryCode || (branch.country ? resolveCountryCode(branch.country) || null : null);

type AccountField = "currency" | "accountNumber" | "iban" | "swift";

const fieldOf = (problem: string): AccountField => {
  if (/^(IBAN|the account number in the IBAN)/.test(problem)) return "iban";
  if (problem.startsWith("SWIFT")) return "swift";
  if (/^(currency|there is already)/.test(problem)) return "currency";
  return "accountNumber";
};

/**
 * The bank account problems in the server's refusal ("…; Bank account 2: IBAN format is not valid; …"), each with the
 * account (0 = the first) and the field to mark.
 */
export function accountErrors(message: string): { index: number; field: AccountField; problem: string }[] {
  return [...message.matchAll(/Bank account (\d+): ([\s\S]*?)(?=; Bank account \d+: |$)/g)].map((m) => ({
    index: Number(m[1]) - 1,
    field: fieldOf(m[2]!),
    problem: m[2]!,
  }));
}

const NUMBER_FIELDS = ["accountNumber", "iban", "swift"] as const;

/**
 * The server's marks that go when the bank accounts are changed. `changed`: the form's changed values; `now`: the
 * accounts as they are then. A number's three marks go once one of the three is typed in, as they are checked together;
 * those of a currency there twice once none is. A row added or removed reports every row whole: nothing is corrected in them.
 */
export function settledMarks(changed: readonly (object | undefined)[], now: readonly { currency: string }[]): { index: number; field: AccountField }[] {
  const numbers = changed.flatMap((row, index) => {
    const [field, ...more] = Object.keys(row ?? {});
    return !more.length && NUMBER_FIELDS.some((f) => f === field) ? NUMBER_FIELDS.map((f) => ({ index, field: f })) : [];
  });
  if (new Set(now.map((a) => a.currency)).size < now.length) return numbers;
  // One more than there are now: a row just removed still has its number.
  return [...numbers, ...Array.from({ length: now.length + 1 }, (_, index) => ({ index, field: "currency" as const }))];
}

type CompanyField = "ico" | "dic" | "email" | "web" | "defaultDueDays";

/** What the server says of each field of the company, in the order the form shows them. */
const COMPANY_PROBLEMS: readonly [CompanyField, RegExp][] = [
  ["ico", /^IČO /],
  ["dic", /^(DIČ|Czech DIČ|A VAT payer needs a DIČ)/],
  ["email", / is not an e-mail address$/],
  ["web", / is not a web address$/],
  ["defaultDueDays", /^Default due days /],
];

/** The company's fields the server refused ("IČO check digit does not match; …"), each with its problem, the first shown first. */
export function companyErrors(message: string): { field: CompanyField; problem: string }[] {
  const problems = message.replace(/(^|; )Bank account \d+: [\s\S]*$/, "").split("; ");
  return COMPANY_PROBLEMS.flatMap(([field, says]) => {
    const problem = problems.find((text) => says.test(text));
    return problem ? [{ field, problem }] : [];
  });
}

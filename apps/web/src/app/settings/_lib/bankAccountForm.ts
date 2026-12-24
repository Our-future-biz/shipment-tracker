// The company's bank accounts compared as the server stores them (api invoicing/lib/issuerAccount.ts normaliseAccount),
// so one account written two ways is no change. The server checks the numbers; here they are only compared.

interface AccountFields {
  currency: string;
  bankName: string;
  accountNumber: string;
  iban: string;
  swift: string;
}

const plain = (text: string | null | undefined) => (text ?? "").replace(/\s/g, "").toUpperCase();
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

/** "000019-0002000145399/0800" as "19-2000145399/0800"; "" when it is not written the Czech and Slovak way. */
function domesticNumber(text: string): string {
  const m = /^(?:0*(\d{1,6})-)?0*(\d{1,10})\/(\d{4})$/.exec(text);
  if (!m) return "";
  const prefix = (m[1] ?? "").replace(/^0+/, "");
  return `${prefix && `${prefix}-`}${m[2]}/${m[3]}`;
}

/** The number a Czech (or, with `slovak`, a Slovak) IBAN holds; "" of any other. */
function numberInIban(iban: string, slovak = false): string {
  const m = /^(CZ|SK)\d{2}(\d{4})(\d{6})(\d{10})$/.exec(iban);
  return m && (m[1] === "CZ" || slovak) ? domesticNumber(`${m[3]}-${m[4]}/${m[2]}`) : "";
}

/** The account as it is stored: a number without padding zeros, an IBAN written in the number's field where it belongs. */
export function storedAccount(a: AccountFields): AccountFields {
  const typed = plain(a.accountNumber);
  const inNumber = IBAN.test(typed) ? typed : "";
  const iban = plain(a.iban) || inNumber;
  const number = domesticNumber(typed) || numberInIban(inNumber) || (inNumber && inNumber === iban ? "" : typed);
  return { currency: plain(a.currency), bankName: (a.bankName ?? "").trim(), accountNumber: number, iban, swift: plain(a.swift) };
}

/** Whether a payment to either goes to the same account, by its number or its IBAN. */
export function samePayee(a: AccountFields, b: AccountFields): boolean {
  const ids = (x: AccountFields) => {
    const { accountNumber, iban } = storedAccount(x);
    return [accountNumber, numberInIban(iban, true) || iban].filter(Boolean);
  };
  const of = ids(b);
  return ids(a).some((id) => of.includes(id));
}

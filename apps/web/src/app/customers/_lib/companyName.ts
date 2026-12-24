/** The server's own words for an empty name, said before a request it would refuse is sent. */
export const EMPTY_COMPANY_NAME = "The company name can't be empty";

/** A typed company name as a rename saves it (trimmed), or null when nothing would be left. */
export function renamedCompany(typed: string): string | null {
  return typed.trim() || null;
}

/** The longest company name the server takes, in bytes: a letter with a diacritic counts twice. */
export const COMPANY_NAME_MAX_BYTES = 300;

/** Why a typed company name is refused before it is sent; null when it fits. */
export function companyNameTooLong(typed: string): string | null {
  return new TextEncoder().encode(typed).length > COMPANY_NAME_MAX_BYTES
    ? `The company name is too long: at most ${COMPANY_NAME_MAX_BYTES} characters, a letter with a diacritic counts twice`
    : null;
}

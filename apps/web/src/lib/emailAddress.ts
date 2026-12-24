// One e-mail address and nothing after it, as the server takes it (api invoicing lib/receivables EMAIL): the domain is
// letters, digits, dots and dashes, so "eva@example.com," or "…;" is refused where it is typed.
const EMAIL = /^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)+$/u;

export const isEmailAddress = (v: string): boolean => EMAIL.test(v.trim());

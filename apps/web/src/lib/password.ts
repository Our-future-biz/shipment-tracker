// A new password as the server takes it (apps/api lib/loginRules, passwordRefusal), so the form says what is wrong
// before it is sent. The server judges. Pure.

export const MIN_PASSWORD_LENGTH = 12;
export const PASSWORD_RULES = `At least ${MIN_PASSWORD_LENGTH} characters, and not your e-mail address. A few words in a row are easy to remember.`;

/** What is still wrong with a new password typed twice; null when it can be sent. */
export function newPasswordProblem(password: string, again: string, email: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `The password needs at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.trim().toLowerCase() === email.trim().toLowerCase()) return "The password cannot be your e-mail address.";
  if (password !== again) return "The two passwords are not the same.";
  return null;
}

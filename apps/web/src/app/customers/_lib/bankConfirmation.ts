// How a supplier's new bank account was confirmed, and who confirmed it (Owl Council 3, F2·H1·C6): the
// answer to a fake "our bank account changed" e-mail is a call back to a number we already had. The server
// asks for both whenever a save adds an account; these mirror it so the card asks before Save.

export const MAX_CONFIRMATION = 300;
export const MAX_CONFIRMED_BY = 120;

/** The draft lists an account the saved terms do not (both lists are normalised): the save needs its confirmation. */
export const accountAdded = (saved: readonly string[], draft: readonly string[]): boolean => draft.some((a) => !saved.includes(a));

/** What the save still lacks for an added account, as the server would refuse it; null when nothing. */
export function confirmationProblem(added: boolean, how: string | undefined, confirmedBy: string | undefined): string | null {
  if (!added) return null;
  if (!(how ?? "").trim()) return "Say how the new bank account was confirmed";
  if (!(confirmedBy ?? "").trim()) return "Say who confirmed the new bank account";
  return null;
}

/** How the last added account was confirmed, in words, or that it is not recorded (an account added before it was asked). */
export function confirmationNote(how: string, confirmedBy: string): string {
  if (!how.trim()) return "How it was confirmed is not recorded.";
  return `Confirmed by ${confirmedBy.trim() || "someone not named"}: ${how.trim()}`;
}

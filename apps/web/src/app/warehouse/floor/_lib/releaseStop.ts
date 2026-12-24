// A WH release floor mode sent that the prepayment stop refused (api warehouse services/releasePayment). The
// server's sentence ends by telling a manager to give a reason - a field floor mode does not have (mock test council
// n28). Its first sentence says why; what to do next points to the full gate job, which asks a manager for the
// reason and offers a user "Ask a manager to release".

/** The stop's first sentence (why it stopped), without what the server says to do next. */
export function stopWhy(message: string): string {
  const end = message.search(/\.\s/);
  return (end >= 0 ? message.slice(0, end + 1) : message).trim();
}

/**
 * What floor mode says of the stop, followed by a link to the full gate job (`next`). A warehouse account
 * (`hand`) has no gate job page: the server tells it in a sentence of its own, without amounts ("… it is held
 * for payment. Ask a manager to release it."), shown as it is, with no link (`next` "").
 */
export function floorReleaseStopText(message: string, manager: boolean, hand = false): { why: string; next: string } {
  if (hand) return { why: message.trim(), next: "" };
  return { why: stopWhy(message), next: manager ? "Release it with a reason on the full gate job" : "Ask a manager to release it on the full gate job" };
}

/** A WH release whose shipment could not be read: said over the hand-over dialog, which stays open to try again; a manager gives the reason on the full gate job. */
export function floorNotReadText(message: string, manager: boolean): string {
  return manager ? `${stopWhy(message)} Or release it with a reason on the full gate job.` : message;
}

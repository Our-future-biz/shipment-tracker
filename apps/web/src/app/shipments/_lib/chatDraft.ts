/** What stays in the chat's box once `sent` is on its way: what was typed since, or another message begun over it. */
export function leftAfterSending(now: string, sent: string): string {
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
}

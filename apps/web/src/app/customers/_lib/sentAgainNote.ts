import type { controllers } from "@/lib/api/client";

/** What "Send again" on a company's page ended in: what failed once more, or did not go out yet, is said, not called sent. */
export function sentAgainNote(answer: Pick<controllers.CustomerSendAgainResponse, "unsent" | "stillWaiting">): { tone: "success" | "warning" | "error"; text: string } {
  if (answer.unsent) return { tone: "error", text: "Still not sent — see the reason" };
  if (answer.stillWaiting) return { tone: "warning", text: "Not sent yet. It is tried again by itself within a few minutes" };
  return { tone: "success", text: "Sent again" };
}

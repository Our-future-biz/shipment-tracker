import type { interfaces } from "@/lib/api/client";

/**
 * Who may change a quote the signed-in user may only read, in one sentence ("Only a@b.cz (Quoted by)
 * or a manager can change this quote."): the server's reason (permissions.editBlockedReason). Null
 * when the user may change it.
 */
export function editBlockedText(permissions: Pick<interfaces.SalesQuoteItem["permissions"], "canEdit" | "editBlockedReason">): string | null {
  if (permissions.canEdit) return null;
  const reason = permissions.editBlockedReason?.trim() || "only the person in Quoted by or a manager can change this quote";
  return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}.`;
}

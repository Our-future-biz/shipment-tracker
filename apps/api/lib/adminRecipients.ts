/**
 * Who an app alert is written to, one To list per message: the admins of one company each, and the superadmins
 * (who work for every company) in a message of their own. One list over every company would show
 * each tenant's admins the addresses of every other tenant's.
 */
export function adminRecipientGroups(admins: readonly { email: string; companyId: string; role: string }[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const a of admins) {
    const key = a.role === "superadmin" ? "superadmin" : `company:${a.companyId}`;
    const list = groups.get(key) ?? [];
    list.push(a.email);
    groups.set(key, list);
  }
  return [...groups.values()];
}

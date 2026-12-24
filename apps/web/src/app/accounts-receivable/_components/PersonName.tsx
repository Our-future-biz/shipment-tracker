"use client";

import { useMemo } from "react";
import { useUsers } from "@/hooks/useUsers";
import { userByEmail } from "@/lib/people";

// A person of a job or an invoice (Person in Charge, Holiday Cover, Sales Owner, who issued it or noted a payment) where Accounts Receivable shows them:
// the user by name, the e-mail they are stored by on hover - people by name wherever the app has it, as SalesOwnerText
// does (mock test run). By e-mail while the users load, or for one that is no user's.
// `known`: the name the server gave, for one who is no longer among the users.
export function PersonName({ email, known, className }: { email: string; known?: string; className?: string }) {
  const { users } = useUsers();
  const shown = email.trim();
  const name = userByEmail(shown, users)?.displayName.trim();
  return (
    <span className={className} title={shown || undefined}>
      {name || known || shown}
    </span>
  );
}

const NO_USERS: ReturnType<typeof useUsers>["users"] = [];

/** A user's name by e-mail, "" for one unknown or while the users load; one stable function until they change. */
export function useNameOf(): (email: string) => string {
  const people = useUsers();
  const users = people.loaded ? people.users : NO_USERS;
  return useMemo(() => (email: string) => userByEmail(email.trim(), users)?.displayName.trim() ?? "", [users]);
}

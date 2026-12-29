"use client";

import { useMemo } from "react";
import { useUsers } from "@/hooks/useUsers";
import { useAuth } from "@/lib/auth/AuthContext";
import { NO_NAMES, namesOf, type PeopleNames } from "@/lib/personNames";

/**
 * The company's users' names by e-mail, from the list the user pickers already read (one request, cached), and the
 * signed-in user's own: a superadmin working as the company is not on its list.
 */
export function usePeopleNames(): PeopleNames {
  const { users } = useUsers();
  const { user } = useAuth();
  // Until the list is read `users` is a new empty list on every render: the same NO_NAMES then, so
  // what is worked out from the names isn't worked out again each time.
  const read = users.length > 0 ? users : null;
  return useMemo(() => (read ? namesOf(user ? [...read, user] : read) : NO_NAMES), [read, user]);
}

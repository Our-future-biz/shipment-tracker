"use client";

import { useUsers } from "@/hooks/useUsers";
import { personName } from "../_lib/personName";

// A person stored by e-mail, shown by name with the e-mail on hover (CDB#18); see personName.
export function UserNameText({ email }: { email: string }) {
  const { users } = useUsers();
  const name = personName(email, users);
  return name === email.trim() ? <>{name}</> : <span title={email}>{name}</span>;
}

"use client";

import { WarningOutlined } from "@ant-design/icons";
import { useUsers } from "@/hooks/useUsers";
import { personTrouble } from "@/lib/people";
import { splitPersonStamp } from "@/lib/personFields";

/**
 * Marks a person field holding an old name or free text instead of a user, or somebody who has a warehouse
 * account by now, so it gets picked again; `hint` says where. An approval stamp is judged by who is in it, not by its date.
 */
export function UnlinkedPersonMark({ value, hint }: { value: string | null | undefined; hint: string }) {
  const { users, loaded } = useUsers();
  const { person, when } = splitPersonStamp(value);
  const trouble = loaded ? personTrouble(person, users, !!when) : null;
  if (!trouble) return null;
  const why = `"${person}" ${trouble} — ${hint}`;
  return (
    <span role="img" aria-label={why} title={why} className="ml-1 shrink-0 self-center text-amber-500 text-[11px] leading-none">
      <WarningOutlined />
    </span>
  );
}

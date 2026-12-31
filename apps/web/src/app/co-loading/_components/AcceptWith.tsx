"use client";

import { useEffect, useState } from "react";
import { Input, Select } from "antd";
import { useRequestScreening, type AcceptedWith, type AgentChange } from "@/hooks/useCoLoadingServices";
import { useUsers } from "@/hooks/useUsers";
import { useAuth } from "@/lib/auth/AuthContext";
import { offeredUsers, sortedUsers, userMatches } from "@/lib/people";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { shipmentScreeningMarks } from "../_lib/attention";
import { canManageServices } from "../_lib/services";

/** Who has the new shipment in charge: the service's first coordinator still in the company, else whoever accepts (as the server fills it in), until another is picked. */
export function useInCharge(coordinatorIds: readonly string[], opened: unknown) {
  const { user } = useAuth();
  const { users, isLoading } = useUsers();
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [opened]);
  const offered = offeredUsers(users);
  const coordinator = coordinatorIds.map((id) => offered.find((u) => u.id === id)).find((u) => u !== undefined);
  const me = user?.role === "superadmin" ? undefined : offered.find((u) => u.id === user?.id);
  const value = picked ?? coordinator?.email ?? me?.email ?? "";
  return { value, set: setPicked, offered, isLoading };
}

export function InChargeField({ id, inCharge }: { id: string; inCharge: ReturnType<typeof useInCharge> }) {
  const { value, set, offered, isLoading } = inCharge;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL_TEXT}>
        Person in Charge
      </label>
      <Select
        id={id}
        showSearch
        loading={isLoading}
        placeholder="Nobody yet: name one on the shipment"
        value={value || undefined}
        onChange={set}
        options={sortedUsers(offered).map((u) => ({ value: u.email, label: u.displayName || u.email }))}
        filterOption={(input, option) => {
          const u = offered.find((x) => x.email === option?.value);
          return !!u && userMatches(u, input);
        }}
      />
    </div>
  );
}

/** The sanctions screening of a booking's parties while it is about to be accepted, and what it asks for. `of`: null while nothing is. */
export function useScreenedAccept(of: { source: AgentChange["source"]; id: string } | null) {
  const { screening, isLoading, isError } = useRequestScreening(of);
  const isManager = canManageServices(useAuth().user?.role);
  const [reason, setReason] = useState("");
  const id = of?.id;
  useEffect(() => setReason(""), [id]);
  const matched = (screening?.hits ?? 0) > 0;
  const marks = screening ? shipmentScreeningMarks(screening, screening.read) : null;
  return {
    isLoading,
    unread: isError || (screening !== null && !screening.read),
    matched,
    /** The person looking may not accept it. */
    refused: matched && !isManager,
    detail: marks?.known?.detail ?? "",
    reason,
    setReason,
    problem: matched && isManager && !reason.trim() ? "Write why the booking is accepted although a party matched." : null,
    with: (matched && isManager ? { screeningReason: reason.trim() } : {}) as AcceptedWith,
  };
}

export function ScreenedNote({ screened }: { screened: ReturnType<typeof useScreenedAccept> }) {
  if (screened.isLoading) return <p className={`${HINT} m-0`}>Reading the parties&apos; sanctions screening…</p>;
  if (screened.matched)
    return (
      <div className="flex flex-col gap-1.5 rounded border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800" role="alert">
        <span className="font-semibold">A party matched in sanctions screening.</span>
        <span>{screened.detail}</span>
        {screened.refused ? (
          <span>Only a manager accepts this booking. You can still refuse it.</span>
        ) : (
          <Input.TextArea aria-label="Why it is accepted although a party matched" placeholder="Why it is accepted all the same. Our record keeps it; the agent does not see it." rows={2} maxLength={300} value={screened.reason} onChange={(e) => screened.setReason(e.target.value)} />
        )}
      </div>
    );
  if (screened.unread) return <p className="m-0 text-[13px] text-amber-700">The parties&apos; sanctions screening could not be read. Until it can, only a manager accepts this booking.</p>;
  if (!screened.detail) return <p className={`${HINT} m-0`}>Sanctions screening: every party is clear.</p>;
  return (
    <p className="m-0 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800" role="status">
      Sanctions screening: {screened.detail}. You can accept it; screen the party before the cargo moves.
    </p>
  );
}

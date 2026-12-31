"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { Pill } from "@/components/Pill";
import { CountChip, SectionCard } from "@/components/SectionCard";
import { useDecideAgentChange, useServiceAgentChanges, type AgentChangeToDecide } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDayOf, businessToday } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";
import { acceptChangeWords, CHANGE_KIND_LABEL, changeLines, noAcceptWhy } from "../_lib/agentChange";
import { waitsWords } from "../_lib/agentQueue";
import { canManageServices } from "../_lib/services";
import { RefreshFailed } from "./ReadFailed";

// What the handling agent asks to change or cancel of bookings we accepted: until it is answered, the shipment stays as it is.
export function AgentChangesCard({ serviceId, sailingId }: { serviceId: string; /** Only what concerns the cargo in this box. */ sailingId?: string }) {
  const { changes, isError, error, refreshFailed, refetch } = useServiceAgentChanges(serviceId);
  const { accept, refuse } = useDecideAgentChange();
  const isManager = canManageServices(useAuth().user?.role);
  const message = useMessages();
  const [asked, setAsked] = useState<{ change: AgentChangeToDecide; yes: boolean } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setReason("");
    setProblem(null);
  }, [asked]);
  const shown = sailingId ? changes.filter((c) => c.sailing?.id === sailingId) : changes;
  const today = businessToday();
  const busy = accept.isPending || refuse.isPending;

  if (isError)
    return (
      <p className="m-0 text-[13px] text-red-600" role="alert">
        The changes the agent asks for could not be read - {apiErrorMessage(error)}.{" "}
        <Button size="small" onClick={() => void refetch()}>
          Try again
        </Button>
      </p>
    );
  if (shown.length === 0 && notes.length === 0 && !asked) return refreshFailed ? <RefreshFailed boxed what="changes the agent asks for" onRetry={refetch} /> : null;

  const send = async () => {
    if (!asked) return;
    const { change, yes } = asked;
    if (!yes && !reason.trim()) return setProblem("Say why it is refused: the agent sees it.");
    try {
      if (yes) {
        const made = await accept.mutateAsync({ id: change.id, expected: change.updatedAt });
        setNotes(made.notes);
        if (made.over) message.warning(`${made.jobNumber} is changed. Its box is over its limit now`);
        else message.success(change.kind === "cancel" ? `${made.jobNumber} is cancelled` : `${made.jobNumber} is changed`);
      } else {
        await refuse.mutateAsync({ id: change.id, expected: change.updatedAt, reason: reason.trim() });
        message.success("Refused");
      }
      setAsked(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  return (
    <SectionCard title="Changes the agent asks for" bodyClassName="p-0" extra={<CountChip count={shown.length} />}>
      {refreshFailed && <RefreshFailed what="changes the agent asks for" onRetry={refetch} />}
      {notes.map((note) => (
        <p key={note} className="m-0 border-b border-slate-100 px-4 py-3 text-[13px] text-amber-700" role="status">
          {note}
        </p>
      ))}
      <ul className="m-0 list-none p-0">
        {shown.map((c) => {
          const why = noAcceptWhy(c, isManager);
          const waits = waitsWords(businessDayOf(c.askedAt), today);
          return (
            <li key={c.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-2.5 text-[13px] text-slate-700">
              <Pill tone={c.kind === "cancel" ? "red" : "amber"}>{CHANGE_KIND_LABEL[c.kind]}</Pill>
              <span className="min-w-0 flex-1 basis-[260px] [overflow-wrap:anywhere]">
                <Link href={`/shipments/${c.shipmentId}`} className={`${LINK} ${REF} font-semibold`}>
                  {c.jobNumber || "(no number yet)"}
                </Link>{" "}
                {[c.shipper, c.consignee].filter(Boolean).join(" → ")}
                {c.asked &&
                  changeLines(c.was, c.asked).map((l) => (
                    <span key={l.what} className="block">
                      {l.what}: {l.was} → <span className="font-semibold">{l.asked}</span>
                    </span>
                  ))}
                {c.note && <span className="block">“{c.note}”</span>}
                <span className="block text-[12px] text-slate-500">
                  {c.askedByName || "The agent"} · waits <span className={waits.late ? "font-semibold text-red-600" : ""}>{waits.text}</span>
                  {c.sailing && !sailingId && ` · in ${c.sailing.name}`}
                </span>
                {why && <span className="block text-[12px] text-amber-700">{why}</span>}
              </span>
              <span className="ml-auto flex gap-2">
                <Button size="small" type="primary" disabled={c.money && !isManager} aria-label={`Accept the change of ${c.jobNumber}`} onClick={() => setAsked({ change: c, yes: true })}>
                  Accept
                </Button>
                <Button size="small" aria-label={`Refuse the change of ${c.jobNumber}`} onClick={() => setAsked({ change: c, yes: false })}>
                  Refuse
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <AppModal
        open={asked !== null}
        onClose={busy ? () => undefined : () => setAsked(null)}
        title={asked?.yes ? (asked.change.kind === "cancel" ? "Cancel this shipment?" : "Accept this change?") : "Refuse this request?"}
        subtitle={asked ? [asked.change.jobNumber, [asked.change.shipper, asked.change.consignee].filter(Boolean).join(" → ")].filter(Boolean).join(" · ") : undefined}
        footer={
          <div className="flex justify-end gap-2">
            <Button onClick={() => setAsked(null)} disabled={busy}>
              Back
            </Button>
            <Button type="primary" danger={!asked?.yes || asked.change.kind === "cancel"} loading={busy} onClick={() => void send()}>
              {!asked?.yes ? "Refuse" : asked.change.kind === "cancel" ? "Cancel the shipment" : "Accept"}
            </Button>
          </div>
        }
      >
        {asked && (
          <div className="flex flex-col gap-3 text-[13px] text-slate-700">
            {asked.change.asked && (
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH} aria-label="What" />
                    <th className={TH}>Agreed</th>
                    <th className={TH}>Asked</th>
                  </tr>
                </thead>
                <tbody>
                  {changeLines(asked.change.was, asked.change.asked).map((l) => (
                    <tr key={l.what}>
                      <td className={TD}>{l.what}</td>
                      <td className={TD}>{l.was}</td>
                      <td className={`${TD} font-semibold`}>{l.asked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {asked.change.note && <p className="m-0">“{asked.change.note}”</p>}
            {asked.yes ? (
              <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
                {acceptChangeWords(asked.change).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            ) : (
              <>
                <p className={`${HINT} m-0`}>The shipment stays as it is. The agent sees the reason.</p>
                <Input
                  aria-label="Why it is refused"
                  maxLength={300}
                  placeholder="Why it is refused"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setProblem(null);
                  }}
                />
              </>
            )}
            {problem && (
              <p className="m-0 text-red-600" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </AppModal>
    </SectionCard>
  );
}

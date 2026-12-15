"use client";

import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import { Button, Checkbox, DatePicker, Input, Select } from "antd";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useUsers } from "@/hooks/useUsers";
import { useTruckingSwitch } from "@/hooks/useTrucking";
import { Badge } from "@/components/Badge";
import { SectionCard } from "@/components/SectionCard";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { FINANCE_WORK, PILOT_ROLES, financeLine, financeOnPilot, switchEventText, switchMeaning, switchSaveWarning } from "../../_lib/switchText";
import { TruckingLoadError } from "../../_components/TruckingLoadError";

const day = (d: string) => (d ? dayjs(d).format("DD.MM.YYYY") : "");
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

// The company switch (Owl Council 3, T6 · D5): whether the company works in Trucking, from which day, and who is on
// its pilot desk (D1: one desk first; nobody named = all the company's admins, managers and users). Shown to everybody
// who reaches the settings; changed by a superadmin only, for the company they work as. Every change is kept under it.
export function TruckingSwitchCard() {
  const { user } = useAuth();
  const toast = useToast();
  const superadmin = user?.role === "superadmin";
  const { users } = useUsers();
  const { current, error, reload, save, isSaving } = useTruckingSwitch();
  const [mode, setMode] = useState("off");
  const [cutoverDay, setCutoverDay] = useState("");
  const [pilot, setPilot] = useState<string[]>([]);
  // Who of the pilot people does the finance work (Test Council X-Q2): those pages open to pilot people only.
  const [finance, setFinance] = useState<string[]>([]);
  const [note, setNote] = useState("");
  // On with nobody named means the whole company: ticked on purpose, never an empty list left by accident (Test Council S13-02).
  const [everyone, setEveryone] = useState(false);
  useEffect(() => {
    if (!current) return;
    setMode(current.mode);
    setCutoverDay(current.cutoverDay);
    setPilot(current.pilot.map((p) => p.id));
    setFinance(current.finance.map((p) => p.id));
    setEveryone(current.mode === "on" && current.pilot.length === 0);
  }, [current]);
  const options = useMemo(() => {
    const working = users
      .filter((u) => PILOT_ROLES.includes(u.role))
      .map((u) => ({ value: u.id.toLowerCase(), label: `${u.displayName || u.email} (${u.role})` }));
    // A person still on the list whose role no longer works in Trucking keeps their name, never a bare user id (TRC-0079).
    const known = new Set(working.map((o) => o.value));
    const kept = [...(current?.pilot ?? []), ...(current?.finance ?? [])]
      .filter((p) => !known.has(p.id.toLowerCase()) && known.add(p.id.toLowerCase()))
      .map((p) => ({ value: p.id.toLowerCase(), label: `${p.name} (no longer can work in Trucking)` }));
    return [...working, ...kept].sort((a, b) => a.label.localeCompare(b.label));
  }, [users, current]);
  const handleSave = () =>
    save({
      mode,
      cutoverDay: mode === "on" ? cutoverDay : "",
      pilotUserIds: mode === "on" ? pilot : [],
      ...(mode === "on" && !pilot.length && everyone ? { everyone: true } : {}),
      financeUserIds: mode === "on" ? financeOnPilot(finance, pilot) : [],
      note: note.trim(),
    }).then(
      () => {
        setNote("");
        toast.success("Switch saved — logged");
      },
      (e: unknown) => toast.error(apiErrorMessage(e)),
    );
  // Not read, the card says so with the server's words: hidden, nobody could tell the switch from a company without one.
  if (!current) {
    return error ? (
      <SectionCard title="Company switch">
        <TruckingLoadError what="the company switch" error={error} onRetry={() => void reload()} />
      </SectionCard>
    ) : null;
  }
  const dirty =
    mode !== current.mode ||
    (mode === "on" && (cutoverDay !== current.cutoverDay || !sameSet(pilot, current.pilot.map((p) => p.id)) || !sameSet(financeOnPilot(finance, pilot), current.finance.map((p) => p.id))));
  const warning = switchSaveWarning(current, { mode, cutoverDay, pilot, everyone, note });
  const gone = current.pilot.filter((p) => p.gone);
  const financeNow = financeLine(current);

  return (
    <SectionCard title="Company switch">
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <Badge tone={current.open ? "g" : current.mode === "on" ? "a" : ""}>{current.open ? "On" : current.mode === "on" ? `On from ${day(current.cutoverDay)}` : "Off"}</Badge>
        <span className="text-[13px] text-slate-700">{switchMeaning(current)}</span>
      </div>
      {financeNow && <p className={`mt-0 mb-2 text-[13px] ${current.finance.length ? "text-slate-700" : "text-amber-700"}`}>{financeNow}</p>}
      {gone.length > 0 && (
        <p className="mt-0 mb-2 text-[13px] text-amber-700">
          No longer a user who can work in Trucking: {gone.map((p) => p.name).join(", ")}. They do not get in; take them off the list.
        </p>
      )}
      <p className={`${HINT} mt-0 mb-3`}>
        Superadmins always get in, to set up the pilot hauliers, the customers&apos; prices and the service levels before the day. Name everyone who books, prices road quotes or looks after
        hauliers, and the finance people: {FINANCE_WORK} are Trucking pages, open to pilot people only. Accounts Payable (it shows the haulier invoices, and acts on none) and
        the haulier role in the Customer Database follow the company, not the list. A job opened before the cut-over day finishes the old way. Switching off
        closes Trucking to the company&apos;s people again; nothing recorded is lost, and the pilot people and the cut-over day are kept for switching on again. A change takes effect
        within 30 seconds; open screens follow within 5 minutes, or when they are looked at again.
      </p>
      {superadmin ? (
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Trucking</span>
            <Select
              value={mode}
              onChange={setMode}
              className="w-[120px]"
              options={[
                { value: "off", label: "Off" },
                { value: "on", label: "On" },
              ]}
              aria-label="Whether the company works in Trucking"
            />
          </label>
          {mode === "on" && (
            <>
              <label className="flex flex-col gap-1">
                <span className={LABEL_TEXT}>Cut-over day</span>
                <DatePicker
                  format="DD.MM.YYYY"
                  value={cutoverDay ? dayjs(cutoverDay) : null}
                  onChange={(d) => setCutoverDay(d ? d.format("YYYY-MM-DD") : "")}
                  placeholder={current.cutoverDay ? "As it was" : "From now"}
                  aria-label="The day the company starts working in Trucking"
                />
              </label>
              <label className="flex flex-col gap-1 min-w-[280px] flex-1">
                <span className={LABEL_TEXT}>Pilot people</span>
                <Select
                  mode="multiple"
                  value={pilot}
                  onChange={setPilot}
                  options={options}
                  optionFilterProp="label"
                  placeholder="Name the pilot desk"
                  aria-label="The pilot people"
                />
                {pilot.length === 0 && (
                  <Checkbox checked={everyone} onChange={(e) => setEveryone(e.target.checked)}>
                    Everyone in the company (all its admins, managers and users)
                  </Checkbox>
                )}
              </label>
              <label className="flex flex-col gap-1 min-w-[280px] flex-1" title={`Finance does its Trucking work on Trucking's own pages: ${FINANCE_WORK}`}>
                <span className={LABEL_TEXT}>Finance (of the pilot people)</span>
                <Select
                  mode="multiple"
                  value={financeOnPilot(finance, pilot)}
                  onChange={setFinance}
                  options={pilot.length ? options.filter((o) => pilot.includes(o.value)) : options}
                  optionFilterProp="label"
                  placeholder="Who enters, approves, pays and exports haulier invoices"
                  aria-label="The finance people of the pilot"
                />
              </label>
            </>
          )}
          <label className="flex flex-col gap-1 flex-1 min-w-[220px]">
            <span className={LABEL_TEXT}>Note</span>
            <Input value={note} maxLength={500} placeholder="Why (kept with the change)" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button type="primary" disabled={!dirty || !!warning?.blocks} loading={isSaving} onClick={() => void handleSave()}>
            Save switch
          </Button>
          {dirty && warning && <p className="m-0 basis-full text-[13px] text-amber-700">{warning.text}</p>}
        </div>
      ) : (
        <span className={HINT}>Only a superadmin changes the switch.</span>
      )}
      {current.events.length > 0 && (
        <ul className="list-none m-0 mt-3 p-0 text-[13px] text-slate-700">
          {current.events.slice(0, 10).map((e, i) => (
            <li key={`${e.at}-${i}`} className="py-1 border-t border-slate-100">
              <span className="tabular-nums text-slate-500">{businessDateTime(e.at)}</span>
              {e.by ? <span className="text-slate-500"> · {e.by}</span> : null} — {switchEventText(e)}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

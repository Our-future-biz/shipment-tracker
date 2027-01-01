"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Input, Modal, Select, Space } from "antd";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import type { CoLoadingSailing, CoLoadingSailingNew } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday } from "@/lib/date";
import { HINT, LABEL_TEXT, MODAL_TITLE, TD, TH } from "@/styles/ui";
import { alreadyThere, SEVERAL_COUNTS, SEVERAL_STEPS, severalPlan, severalRowProblem, relaidRows, severalRows, withCutoff, withDeparture, type SeveralRow } from "../_lib/severalSailings";
import { SailingDayInput } from "./SailingDayInput";

interface CreateSeveralModalProps {
  open: boolean;
  onClose: () => void;
  /** The service's sailings, as just read: the rows start from the last one, and a week that is there is left out. */
  sailings: readonly CoLoadingSailing[];
  /** weekly | bi_weekly | ad_hoc */
  frequency: string;
  saving: boolean;
  onCreate: (sailings: CoLoadingSailingNew[]) => Promise<unknown>;
}

// "Create several" on a Co-Loading service's page (Council Outlay 19, K9): the next 4, 8 or 12 sailings listed before they
// are made, every row to change or leave out. Made all together or not at all; those the service has already are skipped.
export function CreateSeveralModal({ open, onClose, sailings, frequency, saving, onCreate }: CreateSeveralModalProps) {
  const today = businessToday();
  const plan = severalPlan(sailings, frequency, today);
  const [count, setCount] = useState<number>(SEVERAL_COUNTS[0]);
  const [step, setStep] = useState(7);
  const [first, setFirst] = useState("");
  const [rows, setRows] = useState<SeveralRow[]>([]);
  const [half, setHalf] = useState<ReadonlySet<string>>(new Set());
  const [edited, setEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The rows somebody changed, by their place: laying the others anew keeps them.
  const [changedRows, setChangedRows] = useState<ReadonlySet<number>>(new Set());

  // The rows anew: another number of them, another step or another first departure. `keep`: with what was typed in them.
  const lay = (next: { count?: number; step?: number; first?: string }, keep = false) => {
    const [c, s, f] = [next.count ?? count, next.step ?? step, next.first ?? first];
    setCount(c);
    setStep(s);
    setFirst(f);
    const fresh = plan ? severalRows(plan, f, s, c, sailings, today) : [];
    const moved = next.step !== undefined || next.first !== undefined;
    setRows(keep ? relaidRows(fresh, rows, changedRows, moved, today) : fresh);
    if (!keep) setChangedRows(new Set());
    // A day typed in part is still there when only the number of rows changed.
    setHalf(keep && !moved ? new Set([...half].filter((k) => Number(k.split("-")[0]) < c)) : new Set());
    setError(null);
    ask.stay();
  };
  const relay = (next: Parameters<typeof lay>[0]) => {
    lay(next, true);
    setEdited(true);
  };
  // The sailings are read again as it opens: until something is changed, the rows follow what a colleague made meanwhile.
  const startKey = JSON.stringify([plan, sailings.map((s) => [s.id, s.departureDate, s.vessel, s.voyage])]);
  useEffect(() => {
    if (open && !edited && !saving) lay({ count: SEVERAL_COUNTS[0], step: plan?.step ?? 7, first: plan?.first ?? "" });
    // Only opening, or other sailings, sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, startKey]);

  const close = () => {
    setEdited(false);
    setError(null);
    onClose();
  };
  const ask = useAskToDiscard({ saving, unsaved: edited, onClose: close });
  const change = (i: number, next: (row: SeveralRow) => SeveralRow) => {
    setRows((now) => now.map((r, at) => (at === i ? next(r) : r)));
    setChangedRows((now) => new Set([...now, i]));
    setEdited(true);
    setError(null);
    ask.stay();
  };
  const setHalfAt = (key: string, on: boolean) =>
    setHalf((now) => {
      const next = new Set(now);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const judged = rows.map((row, i) => {
    const there = alreadyThere(row, sailings);
    const on = row.on && !there?.same;
    const typedInPart = ["cutoffDate", "docsCutoffDate", "departureDate"].some((f) => half.has(`${i}-${f}`));
    return { row, there, on, problem: !on || !plan ? null : typedInPart ? "A date is not complete. Finish it, or empty the whole field." : severalRowProblem(row, plan.shared, rows) };
  });
  const wanted = judged.filter((j) => j.on);
  const withDocs = plan !== null && plan.docsLead !== null;

  // One create at a time: a double click must not send them twice.
  const sending = useRef(false);
  const save = async () => {
    if (!plan || saving || sending.current || wanted.length === 0 || wanted.some((j) => j.problem)) return;
    sending.current = true;
    ask.stay();
    const { cutoffTime, docsCutoffTime, ...shared } = plan.shared;
    try {
      await onCreate(
        wanted.map(({ row: { on: _on, cutoffLead: _cut, docsLead: _docs, ...row } }) => ({ ...shared, ...row, cutoffTime: row.cutoffDate ? cutoffTime : "", docsCutoffTime: row.docsCutoffDate ? docsCutoffTime : "" })),
      );
      close();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      sending.current = false;
    }
  };

  return (
    <Modal
      open={open}
      title={<span className={MODAL_TITLE}>Create several sailings</span>}
      onCancel={ask.close}
      width={900}
      destroyOnHidden
      footer={
        <Space wrap>
          {ask.leaving && (
            <span className="text-[13px] text-amber-700" role="alert">
              The sailings are not created. Close again to discard them.
            </span>
          )}
          <Button onClick={ask.close} disabled={saving}>
            {ask.leaving ? "Discard" : "Cancel"}
          </Button>
          <Button type="primary" loading={saving} disabled={wanted.length === 0 || wanted.some((j) => j.problem !== null)} onClick={save}>
            {wanted.length === 0 ? "Create sailings" : `Create ${wanted.length} sailing${wanted.length === 1 ? "" : "s"}`}
          </Button>
        </Space>
      }
    >
      {!plan ? (
        <p className={`${HINT} m-0 pt-2`}>The service has no sailing to start from. Make the first one with Create new sailing.</p>
      ) : (
        <div className="flex flex-col gap-4 pt-2">
          <p className={`${HINT} m-0`}>
            From {plan.from}, the service&apos;s last sailing: {plan.shared.pol} → {plan.shared.pod}, HUB {plan.shared.hub}, {plan.shared.containerCount} × {plan.shared.containerType}
            {plan.shared.cutoffTime && `, cut-off at ${plan.shared.cutoffTime}`}. Change a row, or untick one you do not want. The vessel can be filled in later.
          </p>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>How many</span>
              <Select aria-label="How many sailings" className="w-[90px]" value={count} options={SEVERAL_COUNTS.map((n) => ({ value: n, label: n }))} onChange={(n) => relay({ count: n })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>One every</span>
              <Select aria-label="One every" className="w-[120px]" value={step} options={SEVERAL_STEPS.map((n) => ({ value: n, label: `${n} days` }))} onChange={(n) => relay({ step: n })} />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className={LABEL_TEXT}>First departure</span>
              <SailingDayInput label="First departure" value={first} onChange={(day) => relay({ first: day })} half={false} onHalf={() => undefined} />
            </label>
          </div>
          {rows.length === 0 ? (
            <p className={`${HINT} m-0`} role="status">
              Give the first departure to see the sailings.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse">
                <thead>
                  <tr>
                    <th className={`${TH} w-10`} aria-label="Create it" />
                    <th className={TH}>Vessel or week</th>
                    <th className={TH}>Voyage</th>
                    <th className={TH}>Cut-off</th>
                    {withDocs && <th className={TH}>Documents by</th>}
                    <th className={TH}>Departure</th>
                  </tr>
                </thead>
                <tbody>
                  {judged.map(({ row, there, on, problem }, i) => {
                    const n = i + 1;
                    const day = (field: "cutoffDate" | "docsCutoffDate" | "departureDate", label: string) => (
                      <SailingDayInput
                        label={`${label} of sailing ${n}`}
                        value={row[field]}
                        half={half.has(`${i}-${field}`)}
                        onHalf={(is) => setHalfAt(`${i}-${field}`, is)}
                        onChange={(at) => change(i, (r) => (field === "departureDate" ? withDeparture(r, at || null, today) : withCutoff(r, field, at || null)))}
                      />
                    );
                    return (
                      <tr key={i} className={on ? "" : "opacity-60"}>
                        <td className={`${TD} align-top`}>
                          <Checkbox aria-label={`Create sailing ${n}`} checked={on} disabled={there?.same} onChange={(e) => change(i, (r) => ({ ...r, on: e.target.checked }))} />
                        </td>
                        <td className={`${TD} align-top`}>
                          <Input aria-label={`Vessel or week of sailing ${n}`} value={row.vessel} maxLength={100} onChange={(e) => change(i, (r) => ({ ...r, vessel: e.target.value }))} />
                          {there && <span className="block text-[11px] text-slate-600">{there.same ? `Already there as ${there.name}: skipped` : `${there.name} leaves in the same week`}</span>}
                          {problem && (
                            <span className="block text-[11px] text-red-600" role="alert">
                              {problem}
                            </span>
                          )}
                        </td>
                        <td className={`${TD} align-top`}>
                          <Input aria-label={`Voyage of sailing ${n}`} value={row.voyage} maxLength={40} placeholder="—" onChange={(e) => change(i, (r) => ({ ...r, voyage: e.target.value }))} />
                        </td>
                        <td className={`${TD} align-top`}>{day("cutoffDate", "Cut-off")}</td>
                        {withDocs && <td className={`${TD} align-top`}>{day("docsCutoffDate", "Documents cut-off")}</td>}
                        <td className={`${TD} align-top`}>{day("departureDate", "Departure")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {error && (
            <div role="alert" className="text-[13px] text-red-600">
              {error}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

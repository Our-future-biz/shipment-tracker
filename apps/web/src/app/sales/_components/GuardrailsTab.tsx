"use client";

import { useState } from "react";
import { Alert, Button, Spin } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { ConfirmModal } from "@/components/ConfirmModal";
import { ErrCode, apiErrorMessage, isAPIError } from "@/lib/api";
import { formatAmount } from "@/lib/money";
import { formatPercent } from "@/lib/number";
import { useToast } from "@/lib/toast";
import { useSalesGuardrails, type GuardrailRow as Row } from "@/hooks/useSalesGuardrails";
import { SectionCard } from "@/components/SectionCard";
import { serviceTypeLabel } from "../_lib/types";
import { HINT, TD, TH } from "@/styles/ui";

// Sales Settings → Guardrails (Council Outlay 6): the margin floor of each freight mode, a minimum %
// and a minimum CZK (per container for Sea FCL), judged on the whole quote. A quote below
// its floor can't be sent, or Won without being sent, until a manager approves its margin. Road's
// floor is Trucking's and is shown here only. Everybody sees the floors; those who manage Sales
// change them.
export function GuardrailsTab() {
  const toast = useToast();
  const { guardrails: stored, isLoading, reload, save } = useSalesGuardrails();
  // What was typed, over the floor as it was when typed (`version`): read again since - Retry, a refused save -
  // it stays, and a colleague's change it was not typed over is asked about when it is saved.
  const [edits, setEdits] = useState<Record<string, { percent: number | null; minAmountCzk: number | null; version: string }>>({});
  // A save refused because a colleague changed the same floors since the page read them: what they
  // set, the rows waiting for this manager's decision, and the floors as stored when they are asked.
  const [conflict, setConflict] = useState<{ message: string; rows: { serviceType: string; percent: number; minAmountCzk: number }[]; seen: Row[] | null } | null>(null);

  if (isLoading) return <Spin />;
  if (!stored) return <Alert type="error" showIcon message="Could not load the guardrails." action={<Button size="small" onClick={() => reload()}>Retry</Button>} />;

  const { guardrails, canEdit } = stored;
  const value = (r: Row, key: "percent" | "minAmountCzk") => (r.serviceType in edits ? edits[r.serviceType]![key] : r[key]);
  const changed = guardrails.filter((r) => r.serviceType in edits && (edits[r.serviceType]!.percent !== r.percent || edits[r.serviceType]!.minAmountCzk !== r.minAmountCzk));
  const incomplete = changed.some((r) => edits[r.serviceType]!.percent === null || edits[r.serviceType]!.minAmountCzk === null);
  const setField = (r: Row, key: "percent" | "minAmountCzk", v: number | null) =>
    setEdits((prev) => ({ ...prev, [r.serviceType]: { percent: value(r, "percent"), minAmountCzk: value(r, "minAmountCzk"), version: r.version, ...prev[r.serviceType], [key]: v } }));

  // `against`: the floors the rows are saved over, as this manager has seen them.
  const submit = (rows: { serviceType: string; percent: number; minAmountCzk: number }[], against: Pick<Row, "serviceType" | "version">[]) =>
    save
      .mutateAsync(rows.map((r) => ({ ...r, expectedVersion: against.find((g) => g.serviceType === r.serviceType)?.version ?? "" })))
      .then(() => {
        setConflict(null);
        setEdits({});
        toast.success("Guardrails saved — every quote is judged by them from now on");
      })
      .catch(async (e) => {
        if (isAPIError(e) && e.code === ErrCode.Aborted) setConflict({ message: e.message, rows, seen: (await reload()).data?.guardrails ?? null });
        else toast.error(apiErrorMessage(e));
      });
  // Saved over what the colleague had set when this was asked: changed once more since, it asks again.
  const saveMine = async () => {
    if (!conflict) return;
    const seen = conflict.seen ?? (await reload()).data?.guardrails;
    if (seen) await submit(conflict.rows, seen);
    else toast.error("Could not load the guardrails — try again in a moment");
  };
  const loadTheirs = () => {
    setConflict(null);
    setEdits({});
    void reload();
  };

  return (
    <SectionCard title="Margin guardrails">
      <div className="flex flex-col gap-3 px-2 pb-3">
        <p className="text-[13px] text-slate-700 max-w-[72ch] m-0">
          A quote below the floor of its freight mode can&apos;t be sent, or Won without being sent, until a manager approves its margin. A quote must reach both the % and the CZK minimum.
          A quote that sells with no buying lines always needs approval.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-[13px]">
            <thead>
              <tr>
                <th className={TH}>Freight mode</th>
                <th className={TH}>Minimum margin %</th>
                <th className={TH}>Minimum margin CZK</th>
                <th className={TH}>Set in</th>
              </tr>
            </thead>
            <tbody>
              {guardrails.map((r) => {
                const editable = canEdit && r.setIn === "sales";
                return (
                  <tr key={r.serviceType}>
                    <td className={`${TD} font-semibold`}>
                      <span className="text-slate-900">{serviceTypeLabel(r.serviceType)}</span>
                    </td>
                    <td className={TD}>
                      {editable ? (
                        <DecimalInput aria-label={`${serviceTypeLabel(r.serviceType)} minimum margin %`} min={0} max={100} step={0.5} value={value(r, "percent")} onChange={(v) => setField(r, "percent", v)} suffix="%" className="!w-[130px]" />
                      ) : r.floorUnavailable ? (
                        <span className="text-amber-700">could not be read</span>
                      ) : (
                        <span className="tabular-nums">{formatPercent(r.percent)}</span>
                      )}
                    </td>
                    <td className={TD}>
                      {editable ? (
                        <DecimalInput aria-label={`${serviceTypeLabel(r.serviceType)} minimum margin CZK`} min={0} step={100} value={value(r, "minAmountCzk")} onChange={(v) => setField(r, "minAmountCzk", v)} suffix="CZK" className="!w-[160px]" />
                      ) : r.floorUnavailable ? (
                        <span className="text-amber-700">could not be read</span>
                      ) : (
                        <span className="tabular-nums">{formatAmount(r.minAmountCzk, "CZK")}</span>
                      )}
                      {r.perContainer && <span className="ml-2 text-[12px] text-slate-500">per container</span>}
                    </td>
                    <td className={TD}>
                      <span className={HINT}>{r.setIn === "trucking" ? "Trucking (its margin floor)" : r.changed ? "Sales" : "Sales · starting floor"}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {guardrails.some((r) => r.floorUnavailable) && (
          <Alert
            type="warning"
            showIcon
            message="Trucking's margin floor could not be read. Road quotes can't be sent until it can."
            action={<Button size="small" onClick={() => reload()}>Retry</Button>}
          />
        )}
        {canEdit ? (
          <div className="flex items-center gap-2">
            <Button type="primary" disabled={!changed.length || incomplete} loading={save.isPending} onClick={() => submit(changed.map((r) => ({ serviceType: r.serviceType, percent: edits[r.serviceType]!.percent!, minAmountCzk: edits[r.serviceType]!.minAmountCzk! })), changed.map((r) => ({ serviceType: r.serviceType, version: edits[r.serviceType]!.version })))}>
              Save guardrails
            </Button>
            {changed.length > 0 && (
              <Button disabled={save.isPending} onClick={() => setEdits({})}>
                Discard changes
              </Button>
            )}
          </div>
        ) : (
          <p className="text-[12px] text-slate-500 m-0">Only managers and admins change the guardrails.</p>
        )}
      </div>
      <ConfirmModal
        open={!!conflict}
        title="A colleague changed these guardrails"
        description={`${conflict?.message ?? ""}. Save yours over it, or load what is stored now?`}
        confirmLabel="Save mine"
        cancelLabel="Load theirs"
        loading={save.isPending}
        onConfirm={() => void saveMine()}
        onClose={loadTheirs}
        // Closed without a choice: what was typed stays, and is asked about again when it is saved.
        onDismiss={() => setConflict(null)}
      />
    </SectionCard>
  );
}

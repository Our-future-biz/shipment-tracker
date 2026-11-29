"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { Button, DatePicker, Input, Select } from "antd";
import { useAuth } from "@/lib/auth/AuthContext";
import { businessToday, formatDate, formatDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useWarehouseSwitch } from "@/hooks/useWarehouseSwitch";
import { Badge } from "@/components/Badge";
import { ConfirmModal } from "@/components/ConfirmModal";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { errorMessage } from "../../gate-log/_lib/gate";
import { Card } from "../../_components/tabs/shared";

const MODE_LABEL: Record<string, string> = { live: "Warehouse (live)", concept: "Warehouse Concept" };
const day = (d: string) => formatDate(d);

/**
 * How the card shows: nothing while the switch loads; a switch that could not be read says so with
 * Retry (Test Council review: shown as nothing, a superadmin could not tell it from no card at all).
 */
export const switchCardState = (s: { isLoading: boolean; isError: boolean; hasSwitch: boolean }): "loading" | "error" | "ready" =>
  s.hasSwitch ? "ready" : s.isError ? "error" : "loading";

/** What a switch setting means, in one sentence. */
export function switchMeaning(s: { mode: string; cutoverDay: string; switched: boolean }): string {
  if (s.mode !== "concept") return "This company works in the Warehouse. Warehouse Concept is open to superadmins only.";
  if (s.switched) return `This company works in Warehouse Concept${s.cutoverDay ? ` since ${day(s.cutoverDay)}` : ""}: its people see the module, and the jobs that are positions here have their warehouse dates and details set here only.`;
  return `This company switches to Warehouse Concept on ${day(s.cutoverDay)}. Until then its people work in the Warehouse and only superadmins see the Concept (to carry the stock over).`;
}

/** Fewest characters of the reason a switch back to Live takes (the server's lib/switchOff). */
export const BACK_TO_LIVE_REASON_MIN = 5;

/**
 * What a change of the switch means for the positions that are here already (Test Council S4-03 /
 * S4-13 / X-Q1), or "" when there is nothing to say. To Concept: every position fences its job from
 * the cut-over day - also the ones only tried in the prototype. Back to Live: the positions close to
 * the company's people, and what the phones still hold can no longer be sent.
 */
export function switchWarning(from: string, to: string, positions: { open: number; inStock: number; expected: number }): string {
  const n = positions.open;
  const here = `${n} position${n === 1 ? "" : "s"} here still hold${n === 1 ? "s" : ""} or expect${n === 1 ? "s" : ""} cargo (${positions.inStock} in stock, ${positions.expected} expected)`;
  if (from === "concept" && to === "live") {
    return `${n > 0 ? `${here}. They stay here, closed to the company’s people, and the live Warehouse knows nothing of them. ` : ""}Have every phone send what it still holds first: after the switch its queued stamps are refused. A reason is needed.`;
  }
  if (from !== "concept" && to === "concept" && n > 0) {
    return `${here}. From the cut-over day each of them closes its job’s warehouse dates in Shipments and the live Warehouse — remove the ones that were only tried here first. Until the day, what the live Warehouse receives or releases is carried into the ones nobody has worked here; one already worked here takes only a release made later than its last stamp.`;
  }
  return "";
}

/** The company works in the Concept today, and this save moves its cut-over day to a day still to come. */
export const cutoverMovesLater = (current: { switched: boolean }, mode: string, cutoverDay: string, today: string): boolean => current.switched && mode === "concept" && !!cutoverDay && cutoverDay > today;

// The switch-over (Owl Council 2, M6 / T2 / T5): which warehouse the company works in, and from
// which day. Shown to everybody who reaches the settings; changed by a superadmin only, for the
// company they work as. Every change is kept under it.
export function SwitchOverCard() {
  const { user, company } = useAuth();
  const toast = useToast();
  const superadmin = user?.role === "superadmin";
  const { current, isLoading, isError, retry, save } = useWarehouseSwitch();
  const [mode, setMode] = useState("live");
  const [cutoverDay, setCutoverDay] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!current) return;
    setMode(current.mode);
    setCutoverDay(current.cutoverDay);
  }, [current]);
  const submit = () =>
    save.mutate(
      { mode, cutoverDay: mode === "concept" ? cutoverDay : "", note: note.trim() },
      {
        onSuccess: () => {
          setNote("");
          toast.success("Switch saved — logged");
        },
        onError: (e) => toast.error(errorMessage(e, "Failed to save the switch")),
      },
    );
  const state = switchCardState({ isLoading, isError, hasSwitch: !!current });
  if (state === "error") {
    return (
      <Card title="Switch-over" extra="Which warehouse this company works in">
        <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-slate-700">
          The switch could not be read.
          <Button size="small" onClick={retry}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }
  if (!current) return null;
  const dirty = mode !== current.mode || (mode === "concept" && cutoverDay !== current.cutoverDay);
  // The company the switch is of: a superadmin may be working as another one (Test Council S4-12).
  const companyName = company?.name ?? "";
  const warning = !dirty
    ? ""
    : cutoverMovesLater(current, mode, cutoverDay, businessToday())
      ? `Until ${day(cutoverDay)} the company is back in the live Warehouse: the module closes to its people and its positions’ jobs open again in Shipments and the live Warehouse. ${switchWarning("concept", "live", current.positions ?? { open: 0, inStock: 0, expected: 0 })}`
      : switchWarning(current.mode, mode, current.positions ?? { open: 0, inStock: 0, expected: 0 });
  // A cut-over day moved from a day that has come to one still to come closes the module until then, as
  // "back to Live" does (review of fix step 4): it takes a reason too, and says so.
  const movesLater = cutoverMovesLater(current, mode, cutoverDay, businessToday());
  const reasonMissing = ((current.mode === "concept" && mode === "live") || movesLater) && note.trim().length < BACK_TO_LIVE_REASON_MIN;
  const what = mode === "concept" ? `to Warehouse Concept${cutoverDay ? ` from ${day(cutoverDay)}` : " from now"}` : "back to the live Warehouse";

  return (
    <Card title="Switch-over" extra={companyName ? `Which warehouse ${companyName} works in` : "Which warehouse this company works in"}>
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <Badge tone={current.switched ? "g" : current.mode === "concept" ? "a" : ""}>{current.switched ? "Warehouse Concept" : current.mode === "concept" ? `Concept from ${day(current.cutoverDay)}` : "Warehouse (live)"}</Badge>
        <span className="text-[13px] text-slate-700">{switchMeaning(current)}</span>
      </div>
      <p className={`${HINT} mt-0 mb-3`}>
        Bringing a shipment in: one the warehouse already released is refused, and one it already received comes in with that received day (count it and note its location here). A switch back to
        Warehouse closes the module to the company&apos;s people again; nothing recorded here is lost. A change takes effect within 30 seconds; open screens follow within 5 minutes, or when they are looked at again.
      </p>
      {superadmin ? (
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Works in</span>
            <Select
              value={mode}
              onChange={setMode}
              className="w-[200px]"
              options={[
                { value: "live", label: MODE_LABEL.live },
                { value: "concept", label: MODE_LABEL.concept },
              ]}
              aria-label="Which warehouse the company works in"
            />
          </label>
          {mode === "concept" && (
            <label className="flex flex-col gap-1">
              <span className={LABEL_TEXT}>Cut-over day</span>
              <DatePicker
                format="DD.MM.YYYY"
                value={cutoverDay ? dayjs(cutoverDay) : null}
                onChange={(d) => setCutoverDay(d ? d.format("YYYY-MM-DD") : "")}
                placeholder="From now"
                aria-label="The day the company starts working in Warehouse Concept"
              />
            </label>
          )}
          <label className="flex flex-col gap-1 flex-1 min-w-[220px]">
            <span className={LABEL_TEXT}>Note</span>
            <Input value={note} maxLength={500} placeholder={current.mode === "concept" && mode === "live" ? "Why the company goes back (needed, kept with the change)" : "Why (kept with the change)"} onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button type="primary" disabled={!dirty || reasonMissing} loading={save.isPending} onClick={() => setConfirming(true)}>
            Save switch
          </Button>
          {warning && (
            <p role="status" className="m-0 basis-full rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
              {warning}
            </p>
          )}
        </div>
      ) : (
        <span className={HINT}>Only a superadmin changes the switch.</span>
      )}
      <ConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          submit();
        }}
        title={`Switch ${companyName || "this company"} ${what}?`}
        description={warning || "The change is kept in the switch’s history."}
        confirmLabel="Switch"
        danger={mode === "live"}
        width={460}
      />
      {current.events.length > 0 && (
        <ul className="list-none m-0 mt-3 p-0 text-[13px] text-slate-700">
          {current.events.slice(0, 10).map((e, i) => (
            <li key={`${e.at}-${i}`} className="py-1 border-t border-slate-100">
              <span className="tabular-nums text-slate-500">{formatDateTime(e.at)}</span>
              {e.by ? <span className="text-slate-500"> · {e.by}</span> : null} — {MODE_LABEL[e.mode] ?? e.mode}
              {e.mode === "concept" ? ` from ${e.cutoverDay ? day(e.cutoverDay) : "that day"}` : ""}
              {e.note ? ` — ${e.note}` : ""}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { Button, DatePicker, Input, Select } from "antd";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { WAREHOUSE_MODE_KEY } from "@/hooks/useWarehouseMode";
import { Badge } from "@/components/Badge";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { errorMessage } from "../../gate-log/_lib/gate";
import { Card } from "../../_components/tabs/shared";

const SWITCH_KEY = ["warehouse-concept-switch"] as const;
const MODE_LABEL: Record<string, string> = { live: "Warehouse (live)", concept: "Warehouse Concept" };
const day = (d: string) => (d ? dayjs(d).format("DD.MM.YYYY") : "");

/** What a switch setting means, in one sentence. */
export function switchMeaning(s: { mode: string; cutoverDay: string; switched: boolean }): string {
  if (s.mode !== "concept") return "This company works in the Warehouse. Warehouse Concept is open to superadmins only.";
  if (s.switched) return `This company works in Warehouse Concept${s.cutoverDay ? ` since ${day(s.cutoverDay)}` : ""}: its people see the module, and the jobs that are positions here have their warehouse dates and details set here only.`;
  return `This company switches to Warehouse Concept on ${day(s.cutoverDay)}. Until then its people work in the Warehouse and only superadmins see the Concept (to carry the stock over).`;
}

// The switch-over (Owl Council 2, M6 / T2 / T5): which warehouse the company works in, and from
// which day. Shown to everybody who reaches the settings; changed by a superadmin only, for the
// company they work as. Every change is kept under it.
export function SwitchOverCard() {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const superadmin = user?.role === "superadmin";
  const { data } = useQuery({ queryKey: SWITCH_KEY, queryFn: () => api.warehouseConcept.warehouseSwitchGet() });
  const current = data?.switch;
  const [mode, setMode] = useState("live");
  const [cutoverDay, setCutoverDay] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!current) return;
    setMode(current.mode);
    setCutoverDay(current.cutoverDay);
  }, [current]);
  const save = useMutation({
    mutationFn: () => api.warehouseConcept.warehouseSwitchSet({ mode, cutoverDay: mode === "concept" ? cutoverDay : "", note: note.trim() }),
    onSuccess: (res) => {
      queryClient.setQueryData(SWITCH_KEY, res);
      void queryClient.invalidateQueries({ queryKey: WAREHOUSE_MODE_KEY });
      setNote("");
      toast.success("Switch saved — logged");
    },
    onError: (e) => toast.error(errorMessage(e, "Failed to save the switch")),
  });
  if (!current) return null;
  const dirty = mode !== current.mode || (mode === "concept" && cutoverDay !== current.cutoverDay);

  return (
    <Card title="Switch-over" extra="Which warehouse this company works in">
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <Badge tone={current.switched ? "g" : current.mode === "concept" ? "a" : ""}>{current.switched ? "Warehouse Concept" : current.mode === "concept" ? `Concept from ${day(current.cutoverDay)}` : "Warehouse (live)"}</Badge>
        <span className="text-[13px] text-slate-700">{switchMeaning(current)}</span>
      </div>
      <p className={`${HINT} mt-0 mb-3`}>
        Bringing a shipment in: one the warehouse already released is refused, and one it already received comes in with that received day (count it and note its location here). A switch back to
        Warehouse closes the module to the company&apos;s people again; nothing recorded here is lost.
      </p>
      {superadmin ? (
        <div className="flex items-end gap-3 flex-wrap">
          <label className="flex flex-col gap-1">
            <span className={LABEL_TEXT}>Works in</span>
            <Select
              value={mode}
              onChange={setMode}
              style={{ width: 200 }}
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
            <Input value={note} maxLength={500} placeholder="Why (kept with the change)" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Button type="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
            Save switch
          </Button>
        </div>
      ) : (
        <span className={HINT}>Only a superadmin changes the switch.</span>
      )}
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

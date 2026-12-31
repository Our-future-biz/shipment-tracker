"use client";

import { useState, type ReactNode } from "react";
import { Button, Checkbox } from "antd";
import { AppModal } from "@/components/AppModal";
import { ConfirmModal } from "@/components/ConfirmModal";
import { EMPTY_CELL } from "@/components/EmptyCell";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useNarrowWindow } from "@/hooks/useNarrowWindow";
import { useAgentQueue, useAgentQueueActions, useAgentSailings, type AgentBox, type AgentSailing } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDayWords } from "@/lib/date";
import { useMessages } from "@/lib/toast";
import { HINT, REF } from "@/styles/ui";
import { addUp, boxesFor, overPlanWords, shipmentsWords, ticksFull } from "../../_lib/agentQueue";
import { canLoadPart } from "../../_lib/agentRecord";
import { tableCbm, tableKg } from "../../_lib/boxUtilization";
import { stageHasLeft } from "../../_lib/sailings";
import { PhoneBar } from "../../_components/PhoneCards";
import { LoadedPartModal } from "../../_components/LoadedPartModal";
import { ShortShippedModal } from "../../_components/ShortShippedModal";
import { FormFooter } from "./FormFooter";
import { PickBoxModal } from "./PickBoxModal";

/** What the agent does with its shipments in a box it fills itself. */
export interface BoxBar {
  ticked: readonly string[];
  set: (ids: string[]) => void;
  /** The buttons for the ticked ones, over the table. On a phone they are at the bottom of the screen instead. */
  buttons: ReactNode;
  /** On a phone, the large Loaded button of one shipment; null once it cannot be marked. */
  loaded: ((s: AgentBox["own"][number]) => ReactNode) | null;
}

interface AgentBoxWorkProps {
  sailing: AgentSailing;
  box: AgentBox;
  /** The box was closed here: its details are asked for. */
  onClosed: () => void;
  /** The rest of the page: its buttons stand above it. */
  children: (bar: BoxBar) => ReactNode;
}

// What the agent does with a box of an import service: puts waiting shipments in, takes them out, moves and marks them,
// and closes it. Each takes effect at once. Once the box has left, its marks are ours; one Short-shipped can still be moved on.
export function AgentBoxWork({ sailing, box, onClosed, children }: AgentBoxWorkProps) {
  const { queue } = useAgentQueue();
  const { sailings } = useAgentSailings();
  const { put, takeOut, mark, close } = useAgentQueueActions();
  const message = useMessages();
  const narrow = useNarrowWindow();
  const [ticked, setTicked] = useState<string[]>([]);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState<"move" | "out" | "close" | "short" | null>(null);
  const [part, setPart] = useState<AgentBox["own"][number] | null>(null);
  const isOpen = sailing.stage === "open";
  const left = stageHasLeft(sailing);
  const takes = boxesFor([sailing], sailing.serviceId, businessToday()).length > 0;
  const chosen = box.own.filter((s) => !s.cancelled && ticked.includes(s.id));
  const waiting = (queue?.shipments ?? []).filter((s) => s.serviceId === sailing.serviceId && s.status === "waiting_box");
  const picked = waiting.filter((s) => adding?.includes(s.id));
  const leave = useAskToDiscard({ saving: put.isPending, unsaved: picked.length > 0, onClose: () => setAdding(null) });
  const over = overPlanWords(sailing.free, addUp(picked));
  const movable = isOpen || (chosen.length > 0 && chosen.every((s) => s.loadState === "short_shipped"));

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      message.success(done);
      setTicked([]);
    } catch (err) {
      message.error(apiErrorMessage(err));
    }
    setAsked(null);
  };
  const ids = chosen.map((s) => s.id);
  const setMark = (state: string, done: string, of = ids) => run(() => mark.mutateAsync({ sailingId: sailing.id, shipmentIds: of, state, ...(state === "loaded" ? { loadedColli: null } : {}) }), done);
  const putIn = async () => {
    try {
      await put.mutateAsync({ sailingId: sailing.id, shipmentIds: picked.map((s) => s.id) });
      message.success(`${shipmentsWords(picked.length)} put in the box`);
      setAdding(null);
    } catch (err) {
      setProblem(apiErrorMessage(err));
    }
  };

  const none = chosen.length === 0;
  const busy = mark.isPending || takeOut.isPending;
  const size = narrow ? "large" : "small";
  const acts = (
    <>
        {!left && (
          <>
            <Button size={size} disabled={none || busy} onClick={() => void setMark("loaded", "Marked Loaded")}>
              Loaded
            </Button>
            {chosen.length === 1 && canLoadPart(chosen[0]!.colli) && (
              <Button size={size} disabled={busy} onClick={() => setPart(chosen[0]!)}>
                Loaded in part
              </Button>
            )}
            <Button size={size} disabled={none || busy} onClick={() => setAsked("short")}>
              Short-shipped
            </Button>
            <Button size={size} disabled={none || busy} onClick={() => void setMark("booked", "Mark taken back")}>
              Clear mark
            </Button>
          </>
        )}
        <Button size={size} disabled={none || busy || !movable} onClick={() => setAsked("move")}>
          Move
        </Button>
        {isOpen && (
          <Button size={size} danger disabled={none || busy} onClick={() => setAsked("out")}>
            Take out
          </Button>
        )}
    </>
  );
  const tickWords = none ? "Tick shipments to change them." : `${shipmentsWords(chosen.length)} ticked.${movable ? "" : ` The box ${left ? "has left" : "is closed"}: only what is Short-shipped can be moved.`}`;
  const buttons = narrow ? null : (
    <>
      <span className={HINT}>{tickWords}</span>
      <span className="ml-auto flex flex-wrap gap-2">{acts}</span>
    </>
  );
  const loaded = (s: AgentBox["own"][number]) =>
    s.cancelled || (s.loadState !== "booked" && s.loadState !== "in_hub") ? null : (
      <Button size="large" disabled={busy} aria-label={`Loaded ${s.jobNumber}`} onClick={() => void setMark("loaded", `${s.jobNumber} marked Loaded`, [s.id])}>
        Loaded
      </Button>
    );

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="primary"
          size={narrow ? "large" : "middle"}
          disabled={!takes}
          onClick={() => {
            setAdding([]);
            setProblem(null);
          }}
        >
          Put shipments in{waiting.length > 0 ? ` (${waiting.length} waiting)` : ""}
        </Button>
        {isOpen && <Button size={narrow ? "large" : "middle"} onClick={() => setAsked("close")}>Close box</Button>}
        {!isOpen && <span className={HINT}>{left ? "This box has left." : "This box is closed for cargo. Ask us to open it again."}</span>}
        {isOpen && !takes && <span className={HINT}>Its departure date has passed: ask us before putting cargo in it.</span>}
      </div>
      {children({ ticked: ids, set: setTicked, buttons, loaded: left ? null : loaded })}
      {narrow && !none && <PhoneBar words={tickWords}>{acts}</PhoneBar>}
      <AppModal
        open={adding !== null}
        onClose={leave.close}
        closable={!put.isPending}
        size="large"
        title="Put shipments in the box"
        subtitle="Confirmed shipments that wait for a box"
        footer={
          <FormFooter
            ask={leave}
            busy={put.isPending}
            extra={
              <span className={`${HINT} mr-auto`}>
                {picked.length > 0 ? `${shipmentsWords(picked.length)} · ${tableKg(addUp(picked).weightKg)} kg · ${tableCbm(addUp(picked).volumeCbm)} cbm` : waiting.length > 0 && "Tick what goes in."}
              </span>
            }
          >
            <Button type="primary" loading={put.isPending} disabled={picked.length === 0} onClick={() => void putIn()}>
              Put in the box
            </Button>
          </FormFooter>
        }
      >
        <div className="flex flex-col gap-3">
          {waiting.length === 0 ? (
            <p className={`${HINT} m-0`}>No confirmed shipment of this service waits for a box.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {waiting.map((s) => (
                <li key={s.id}>
                  <Checkbox
                    checked={!!adding?.includes(s.id)}
                    disabled={ticksFull(picked.length) && !adding?.includes(s.id)}
                    onChange={(e) => {
                      setProblem(null);
                      leave.stay();
                      setAdding((now) => (e.target.checked ? [...(now ?? []), s.id] : (now ?? []).filter((id) => id !== s.id)));
                    }}
                  >
                    <span className={`${REF} font-semibold`}>{s.jobNumber}</span> · {[s.shipper, s.consignee].filter(Boolean).join(" → ")} · {s.weightKg > 0 ? `${tableKg(s.weightKg)} kg` : EMPTY_CELL} · {s.volumeCbm > 0 ? `${tableCbm(s.volumeCbm)} cbm` : EMPTY_CELL}
                    {s.receivedOn && <span className="text-slate-500"> · received {formatDayWords(s.receivedOn)}</span>}
                  </Checkbox>
                </li>
              ))}
            </ul>
          )}
          {over && (
            <p className="m-0 text-[13px] text-amber-700" role="status">
              {over}
            </p>
          )}
          {problem && (
            <p className="m-0 text-[13px] text-red-600" role="alert">
              {problem}
            </p>
          )}
        </div>
      </AppModal>
      <PickBoxModal open={asked === "move"} onClose={() => setAsked(null)} onDone={() => setTicked([])} shipments={chosen} serviceId={sailing.serviceId} sailings={sailings?.coming ?? []} from={sailing} />
      <ShortShippedModal
        open={asked === "short"}
        onClose={() => setAsked(null)}
        what={chosen.length === 1 ? chosen[0]!.jobNumber : shipmentsWords(chosen.length)}
        several={chosen.length > 1}
        hint="We see the reason at once."
        marking={mark.isPending}
        onMark={async (said) => {
          await mark.mutateAsync({ sailingId: sailing.id, shipmentIds: ids, state: "short_shipped", shortReason: said.reason, shortNote: said.note });
          message.success("Marked Short-shipped");
          setTicked([]);
        }}
      />
      <LoadedPartModal
        shipment={part}
        onClose={() => setPart(null)}
        marking={mark.isPending}
        onMark={async (loadedColli) => {
          await mark.mutateAsync({ sailingId: sailing.id, shipmentIds: [part!.id], state: "loaded", loadedColli });
          message.success("Marked Loaded in part");
          setTicked([]);
        }}
      />
      <ConfirmModal
        open={asked === "out"}
        onClose={() => setAsked(null)}
        onConfirm={() => void run(() => takeOut.mutateAsync({ sailingId: sailing.id, shipmentIds: ids }), "Taken out of the box")}
        loading={takeOut.isPending}
        danger
        title={`Take ${shipmentsWords(chosen.length)} out of the box?`}
        description="They stay in your list and wait for a box again."
        confirmLabel="Take out"
      />
      <ConfirmModal
        open={asked === "close"}
        onClose={() => setAsked(null)}
        onConfirm={() => void run(async () => {
            await close.mutateAsync(sailing.id);
            onClosed();
          }, "Box closed for cargo")}
        loading={close.isPending}
        title="Close this box for cargo?"
        description="Nothing can be put in or taken out afterwards; you can still mark what was loaded. Only we can open it again. Next you are asked for the container, seal and weights."
        confirmLabel="Close box"
      />
    </>
  );
}

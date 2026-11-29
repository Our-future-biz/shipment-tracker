"use client";

import { useState } from "react";
import { Input } from "antd";
import type { GateMovement } from "@/hooks/useGateLog";
import { TERMS } from "@/app/warehouse-concept/_lib/glossary";
import { TALLY_CONDITIONS } from "@/app/warehouse-concept/_lib/containerPlan";
import type { ExceptionPrefill } from "@/app/warehouse-concept/_lib/exceptionPrefill";
import { nf } from "@/app/warehouse-concept/gate-log/_lib/gate";
import { REF } from "@/styles/ui";
import type { ExportReceiptDone, ExportReceiptFacts } from "../_lib/exportReceipt";
import { Chip, CountStepper, FloorCard, bigDefault, bigPrimary } from "./floorUi";
import { FloorBack } from "./FloorBack";

export type { ExportReceiptFacts } from "../_lib/exportReceipt";

// The WH receipt of inbound (export) cargo on the phone (Owl Council 2, W5): it was a bare stamp -
// the stock line opened with the declared colli and no location, and on stuffing day nobody knew
// where the cargo was. The same count, condition and location screen loose import cargo has; the
// receipt is still the stamp (it may wait in the phone's queue while offline), and it carries what
// was counted and where it was put.
export function FloorExportReceipt({
  m,
  busy,
  onBack,
  onStamp,
}: {
  m: GateMovement;
  busy: boolean;
  onBack: () => void;
  /** Stamps the receipt with the facts; the position screen shows what follows (FloorExportReceiptDone). */
  onStamp: (facts: ExportReceiptFacts) => void;
}) {
  const [pieces, setPieces] = useState<number | null>(null);
  const [condition, setCondition] = useState("Good");
  const [location, setLocation] = useState("");
  const diff = pieces !== null && m.colli > 0 && pieces !== m.colli;

  const send = () => {
    if (pieces === null || pieces === 0) return;
    onStamp({ pieces, condition, location: location.trim() });
  };

  return (
    <div className="flex flex-col gap-4 pb-28">
      <FloorBack onBack={onBack} title={TERMS.receipt} />
      <ReceiptHeader m={m} />
      <FloorCard title="Count, check and place">
        <div className="flex flex-col gap-3">
          <CountStepper label="Colli counted" value={pieces} onChange={setPieces} />
          {pieces === null && <div className="text-[13px] font-semibold text-amber-700">Count the colli first — {nf(m.colli)} expected.</div>}
          {pieces === 0 && <div className="text-[13px] font-semibold text-red-600">0 colli counted is not a receipt — if the cargo did not come, record a Short exception instead</div>}
          {diff && pieces !== null && pieces > 0 && (
            <div className="text-[13px] font-semibold text-amber-700">
              {pieces < m.colli ? `Short ${m.colli - pieces} — a Short exception opens with the receipt and holds the cargo` : `Over ${pieces - m.colli} — an exception is offered after the receipt`}
            </div>
          )}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Condition">
            {TALLY_CONDITIONS.map((x) => (
              <Chip key={x} on={condition === x} tone={x === "Good" ? "indigo" : "red"} onClick={() => setCondition(x)}>
                {x}
              </Chip>
            ))}
          </div>
          <Input value={location} placeholder="Location (zone / rack)" maxLength={100} onChange={(e) => setLocation(e.target.value)} className="!h-12 !text-[16px]" />
          <p className="m-0 text-[13px] text-slate-500">The stock line opens with the colli counted, at this location.</p>
        </div>
      </FloorCard>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto max-w-[560px]">
          <button type="button" className={bigPrimary} disabled={busy || pieces === null || pieces === 0 || !!m.archivedAt} onClick={send}>
            {busy ? "Stamping…" : pieces === null ? `${TERMS.receipt} — count the colli first` : `Stamp ${TERMS.receipt.toLowerCase()} — ${nf(pieces)} colli`}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReceiptHeader({ m }: { m: GateMovement }) {
  return (
    <FloorCard>
      <div className={`${REF} text-[16px] font-bold text-slate-900`}>{m.positionRef || m.gateRef}</div>
      <div className="text-[14px] text-slate-700">{m.customer || "—"}</div>
      <div className="text-[13px] text-slate-500">
        Expected {nf(m.colli)} colli{m.packing ? ` ${m.packing}` : ""} · {nf(m.weightKg)} kg
      </div>
    </FloorCard>
  );
}

// After the receipt: the shortage it opened, the exception it asks for, and the server's own notice. Shown
// from the stamp's answer, which the position screen keeps (the step itself is done by then).
export function FloorExportReceiptDone({ m, done, onBack, onException }: { m: GateMovement; done: ExportReceiptDone; onBack: () => void; onException: (prefill: ExceptionPrefill) => void }) {
  const { short, ask, facts } = done;
  return (
    <div className="flex flex-col gap-4 pb-28">
      <FloorBack onBack={onBack} title={TERMS.receipt} />
      <ReceiptHeader m={m} />
      <FloorCard title={done.queued ? "Receipt kept on the phone — waiting to send" : "Receipt stamped"}>
        <p className="m-0 text-[14px] text-slate-900">
          {nf(facts.pieces)} colli · {facts.condition}
          {facts.location ? ` · ${facts.location}` : ""}
        </p>
        {done.notice && (
          <p role="status" className="m-0 mt-2 text-[14px] font-semibold text-amber-800">
            {done.notice}
          </p>
        )}
        {!short && !ask && (
          <button type="button" className={`${bigPrimary} mt-3`} onClick={onBack}>
            OK
          </button>
        )}
      </FloorCard>
      {short > 0 && (
        <FloorCard title="Short — the cargo is on hold">
          <p className="m-0 mb-3 text-[14px] text-slate-900">
            <span className="font-semibold">Short {nf(short)} colli</span> against the expected {nf(m.colli)}.
          </p>
          <p className="m-0 mb-3 text-[13px] text-slate-500">
            {done.queued
              ? "The cargo is received with what came. A Short exception opens once the receipt is sent: the cargo is not stuffed until it is resolved, and the job's people are told."
              : "The cargo is received with what came. A Short exception is open: the cargo is not stuffed until it is resolved, and the job's people are told."}
          </p>
          {!ask && (
            <button type="button" className={bigPrimary} onClick={onBack}>
              OK
            </button>
          )}
        </FloorCard>
      )}
      {ask && (
        <FloorCard title="Record an exception?">
          <p className="m-0 mb-3 text-[14px] text-slate-900">
            <span className="font-semibold">{ask.type}</span>
            {ask.type === "Damaged" ? ` — ${facts.condition}` : ` ${ask.pieces} colli against the expected ${nf(m.colli)}`}
          </p>
          <p className="m-0 mb-3 text-[13px] text-slate-500">The cargo is received. While an exception is open it is on hold, and the job&apos;s people are told.</p>
          <div className="flex flex-col gap-2">
            <button type="button" className={bigPrimary} onClick={() => onException(ask)}>
              Damage / short / over
            </button>
            <button type="button" className={bigDefault} onClick={onBack}>
              Not now
            </button>
          </div>
        </FloorCard>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import Link from "next/link";
import { Input } from "antd";
import { KeyOutlined } from "@ant-design/icons";
import type { GateMovement } from "@/hooks/useGateLog";
import { formatDateTime } from "@/lib/date";
import { TripMarker } from "@/components/TripMarker";
import { PIN_MADE_WHERE, TERMS } from "@/app/warehouse-concept/_lib/glossary";
import { pickupHref } from "@/lib/warehouseLinks";
import { Badge } from "../../_lib/gate";
import { MAX_PIN_TRIES, PICKUP_PIN_GATE, pinCheckMessage, type PinCheckResult } from "../../_lib/steps";
import { btnPrimary, Section } from "./fields";
import { HINT, LINK, REF, TD, TH } from "@/styles/ui";

const TONE_BOX = {
  g: "bg-emerald-50 text-emerald-700 border-emerald-200",
  a: "bg-amber-50 text-amber-700 border-amber-200",
  r: "bg-red-50 text-red-700 border-red-200",
} as const;

// Outbound cargo of a position linked to a shipment leaves against the pick-up PIN operations
// made in Shipments (the job's Warehouse tab → Pick-up, which for a job that is a position here is
// this module's pick-up: owner decision Q17). The clerk compares the truck with the pick-up rows, types the PIN the
// driver gives and gets match / no match; a match sets the Pick-up PIN line of the release
// gates OK. The PIN itself is never shown here.
export function PickupPinCheck({ m, verifyPin }: { m: GateMovement; verifyPin: (pin: string) => Promise<{ result: PinCheckResult; tries: number }> }) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ result: PinCheckResult; tries: number } | null>(null);
  const p = m.pickup;
  if (!p) return null;

  const out = m.transportLegs.find((l) => l.leg === "OUT");
  const truckPlate = out?.plate || m.plate;
  const truckDriver = out?.driver || m.driver;
  const verified = m.releaseGates.some((g) => g.g === PICKUP_PIN_GATE && g.s === "OK");
  // Once verified, further tries would only use up the PIN's shared tries (other gate rows of
  // the same shipment need them), so the check is closed until operations make a new PIN.
  const canCheck = p.pinSet && !p.locked && !verified && /^\d{4,6}$/.test(pin) && !busy;
  const msg = last ? pinCheckMessage(last.result, last.tries) : null;

  const check = async () => {
    if (!canCheck) return;
    setBusy(true);
    try {
      setLast(await verifyPin(pin));
    } catch {
      // The caller reports the error.
      setLast(null);
    } finally {
      setPin("");
      setBusy(false);
    }
  };

  const status = !p.pinSet ? (
    <Badge tone="r">Not generated yet</Badge>
  ) : p.locked ? (
    <Badge tone="r">Locked</Badge>
  ) : verified ? (
    <Badge tone="g">Verified</Badge>
  ) : (
    <Badge tone="b">Set</Badge>
  );

  return (
    <Section title={TERMS.pickupPin} icon={<KeyOutlined />} extra={status}>
      <div className={`${HINT} mb-2`}>
        Pick-up from Shipments — compare with the truck at the gate.
        {p.pinSet && p.pinCreatedAt ? ` PIN generated ${formatDateTime(p.pinCreatedAt)}${p.pinCreatedBy ? ` · ${p.pinCreatedBy}` : ""}.` : ""}
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th className={`${TH} first:pl-0`}>Haulier</th>
            <th className={TH}>{TERMS.plate}</th>
            <th className={`${TH} last:pr-0`}>{TERMS.driver}</th>
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r, i) => (
            <tr key={i}>
              <td className={`${TD} first:pl-0 break-words`}>
                {r.haulier || "—"}
                <TripMarker x={r} className="ml-1.5" />
              </td>
              <td className={`${TD} ${REF}`}>{r.licensePlate || "—"}</td>
              <td className={`${TD} last:pr-0 break-words`}>{r.driver || "—"}</td>
            </tr>
          ))}
          {p.rows.length === 0 && (
            <tr>
              <td colSpan={3} className={`${TD} first:pl-0`}>
                <span className="text-slate-400">No pick-up entered in Shipments yet.</span>
              </td>
            </tr>
          )}
          {/* The truck to compare with the rows above, in grey. */}
          <tr className="[&>td]:border-b-0">
            <td className={`${TD} first:pl-0`}>
              <span className="italic text-slate-500">Truck at the gate (OUT)</span>
            </td>
            <td className={`${TD} ${REF}`}>
              <span className="text-slate-500">{truckPlate || "—"}</span>
            </td>
            <td className={`${TD} last:pr-0`}>
              <span className="text-slate-500">{truckDriver || "—"}</span>
            </td>
          </tr>
        </tbody>
      </table>

      {m.impRelease ? null : verified ? (
        <div className="mt-3 flex flex-col gap-2">
          {/* The match just found stays shown above the closed check, so the clerk sees it (WHC-1319). Only a match: a
              floor phone may have verified the PIN after this page's own try, whose "No match" no longer holds. */}
          {msg && last?.result === "match" && <div className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${TONE_BOX[msg.tone]}`}>{msg.text}</div>}
          <div className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${TONE_BOX.g}`}>PIN verified — no further check needed.</div>
        </div>
      ) : (
        <div className="mt-3">
          <div className={`${HINT} mb-1.5`}>
            {p.pinSet ? (
              `${p.tries} of ${MAX_PIN_TRIES} tries used`
            ) : m.shipmentId ? (
              <>
                {PIN_MADE_WHERE}{" "}
                <Link href={pickupHref(m.shipmentId)} className={LINK}>
                  Open the job
                </Link>
              </>
            ) : (
              PIN_MADE_WHERE
            )}
          </div>
          <div className="flex gap-2">
            <Input
              size="middle"
              className="!w-40 tabular-nums tracking-[0.3em]"
              placeholder="PIN"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={pin}
              disabled={!p.pinSet || p.locked || busy}
              aria-label="PIN the driver gives"
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              onPressEnter={check}
            />
            <button type="button" className={btnPrimary} disabled={!canCheck} onClick={check}>
              Check PIN
            </button>
          </div>
          {msg && <div className={`mt-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${TONE_BOX[msg.tone]}`}>{msg.text}</div>}
          {!msg && p.locked && <div className={`mt-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${TONE_BOX.r}`}>{pinCheckMessage("locked", p.tries).text}</div>}
        </div>
      )}
    </Section>
  );
}

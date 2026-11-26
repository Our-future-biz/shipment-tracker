"use client";

import { useState } from "react";
import { Button } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { SectionCard } from "@/components/SectionCard";
import { toAcceptCount, useChargesToBill, type ChargeToBill, type PositionCharges } from "@/hooks/useChargesToBill";
import { useCanSeeWarehouseConcept } from "@/hooks/useWarehouseMode";
import { apiErrorMessage } from "@/lib/api";
import { formatDateTime } from "@/lib/date";
import { formatNumber } from "@/lib/number";
import { useMessages } from "@/lib/toast";
import { HINT } from "@/styles/ui";

// "Warehouse charges to bill" (Owl Council 2, F5; the owner's answer: proposed selling lines that
// Operations accept, never lines written by themselves). What the warehouse did for the job that
// may be charged: storage comes priced by the storage clock; stripping, stuffing, re-weighing,
// labels and a survey come with what was done, and the one adding them gives the price. "Add to
// Selling" writes an ordinary selling line on the job, ticked for the invoice - once per charge.
// Shown only to who may open Warehouse Concept, and only when there is something to bill.

const czk = (n: number) => `${formatNumber(n, n % 1 ? 2 : 0, "0")} CZK`;

export function ChargesToBillCard({
  shipmentId,
  movementId,
  className = "mb-4",
}: {
  shipmentId: string | null | undefined;
  /** Only this gate record's charges (the gate job); left out, every gate record of the job (Costs Breakdown). */
  movementId?: string;
  className?: string;
}) {
  const { allowed } = useCanSeeWarehouseConcept();
  const { positions, invoicingRead, isError, accept, acceptingKey } = useChargesToBill(shipmentId, allowed);
  const shown = movementId ? positions.filter((p) => p.movementId === movementId) : positions;
  if (!allowed || !shipmentId || isError || shown.length === 0) return null;
  const open = toAcceptCount(shown);

  return (
    <div className={className}>
    <SectionCard title="Warehouse charges to bill" extra={<span className={HINT}>{open > 0 ? `${open} to add` : "all on the job’s Selling"}</span>} bodyClassName="p-0">
      {!invoicingRead && <p className="m-0 px-4 pt-3 text-[13px] text-amber-700">Invoicing could not be asked what is on the job already — nothing can be added right now. Reload in a moment.</p>}
      <ul className="m-0 list-none p-0 divide-y divide-slate-100">
        {shown.flatMap((p) => p.charges.map((c) => <ChargeRow key={c.ref} position={p} charge={c} many={shown.length > 1} canAdd={invoicingRead} adding={acceptingKey === `${p.movementId}:${c.key}`} busy={acceptingKey !== null} accept={accept} />))}
      </ul>
    </SectionCard>
    </div>
  );
}

function ChargeRow({
  position,
  charge: c,
  many,
  canAdd,
  adding,
  busy,
  accept,
}: {
  position: PositionCharges;
  charge: ChargeToBill;
  /** More than one gate record is listed: each row names its own. */
  many: boolean;
  canAdd: boolean;
  adding: boolean;
  busy: boolean;
  accept: (req: { movementId: string; key: string; unitPriceCzk?: number }) => Promise<unknown>;
}) {
  const messageApi = useMessages();
  const [price, setPrice] = useState<number | null>(null);
  const untariffed = c.unitPriceCzk === null;
  const onAdd = async () => {
    try {
      await accept({ movementId: position.movementId, key: c.key, ...(untariffed ? { unitPriceCzk: price ?? undefined } : {}) });
      messageApi.success(`${c.label}: added to the job’s Selling`);
    } catch (e) {
      messageApi.error(`Not added: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-slate-900">
          {c.label}
          {many && <span className={`${HINT} ml-2 font-normal`}>{position.ref}</span>}
        </div>
        <div className="text-[13px] text-slate-700">
          {c.qty} {c.unit}
          {c.qty === 1 ? "" : "s"}
          {c.unitPriceCzk !== null && c.amountCzk !== null ? ` × ${czk(c.unitPriceCzk)} = ${czk(c.amountCzk)}` : " — no tariff in the app: give the price"}
        </div>
        <div className={`${HINT} break-words`}>{c.basis}</div>
        {c.running && !c.accepted && <div className="text-[12px] font-medium text-amber-700">The cargo is still in the warehouse: the days still grow. Added now, the line holds today’s figure.</div>}
      </div>
      {c.accepted ? (
        <div className="text-right text-[13px]">
          <div className="font-semibold text-emerald-700">
            On the job’s Selling: {formatNumber(c.accepted.amount, c.accepted.amount % 1 ? 2 : 0, "0")} {c.accepted.currency}
          </div>
          <div className={HINT}>since {formatDateTime(c.accepted.addedAt)}</div>
          {c.differsByCzk !== null && (
            <div className="text-[12px] font-medium text-amber-700">
              The tariff says {czk(c.amountCzk ?? 0)} now ({c.differsByCzk > 0 ? "+" : "−"}
              {czk(Math.abs(c.differsByCzk))}) — change the line on Costs Breakdown
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          {untariffed && (
            <DecimalInput
              aria-label={`${c.label}: price per ${c.unit} in CZK`}
              min={0}
              max={10_000_000}
              precision={2}
              placeholder={`CZK per ${c.unit}`}
              className="!w-[140px]"
              value={price}
              onChange={(v) => setPrice(typeof v === "number" ? v : null)}
            />
          )}
          <Button size="small" type="primary" onClick={onAdd} loading={adding} disabled={!canAdd || (busy && !adding) || (untariffed && price === null)}>
            Add to Selling
          </Button>
        </div>
      )}
    </li>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { Button, InputNumber, Modal, type GetRef } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import type { CostLine } from "@/app/sales/_lib/types";
import { fmtMoney, moneyInputParser, round2 } from "@/lib/money";
import { lineRate, perBasisText, withRate } from "@/app/sales/_lib/salesQuote";
import { LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";

/** The selling line a buying line becomes with a markup in %: the same charge, quantity and basis, its rate marked up. */
export function sellingFromBuying(line: CostLine, markupPct: number): CostLine {
  return sellingAt(line, round2(lineRate(line) * (1 + markupPct / 100)));
}

// The selling line of a buying line at this rate (per W/M, container or chargeable kg, or the whole line).
function sellingAt(line: CostLine, rate: number): CostLine {
  const selling: CostLine = {
    type: line.type,
    chargeCode: line.chargeCode,
    description: line.description,
    currency: line.currency,
    amount: rate,
    value: line.value ?? 1,
    ...(line.basis ? { basis: line.basis } : {}),
  };
  return withRate(selling, rate, line.value ?? 0);
}

/** Why an amount can't be the selling price: below 0, by a markup under -100 % or a sum off it larger than the buying. */
export const sellingProblem = (selling: number | null): string | null => (selling !== null && selling < 0 ? "The selling price would be below 0" : null);

interface AddToSellingDialogProps {
  // The buying line that just got its amount.
  line: CostLine;
  onAdd: (selling: CostLine) => void;
  onClose: () => void;
}

// Asked when a buying line gets its amount: whether the charge goes to selling as well, and with
// what markup - in %, or as a lump sum on top. The selling amount can be typed instead; each of
// the three follows the one typed. A line charged per W/M, per container or per chargeable kg is marked up per unit.
export function AddToSellingDialog({ line, onAdd, onClose }: AddToSellingDialogProps) {
  const buying = lineRate(line);
  const per = perBasisText(line.basis);
  const [markup, setMarkup] = useState<number | null>(null);
  const [lump, setLump] = useState<number | null>(null);
  const [selling, setSelling] = useState<number | null>(null);
  const name = (line.description ?? "").trim() || line.type;
  const markupInput = useRef<GetRef<typeof InputNumber>>(null);

  // The caret goes to the markup once the dialog is up - after the amount that opened it has
  // given the focus back to its own cell (the dialog does not take it by itself).
  useEffect(() => {
    const timer = setTimeout(() => markupInput.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  // The three from a selling amount; the one typed is kept as typed.
  const fromSelling = (amount: number | null) => {
    setSelling(amount);
    setLump(amount === null ? null : round2(amount - buying));
    setMarkup(amount === null || !buying ? null : round2((amount / buying - 1) * 100));
  };
  const changeMarkup = (pct: number | null) => {
    fromSelling(pct === null ? null : round2(buying * (1 + pct / 100)));
    setMarkup(pct);
  };
  const changeLump = (sum: number | null) => {
    fromSelling(sum === null ? null : round2(buying + sum));
    setLump(sum);
  };

  const problem = sellingProblem(selling);
  const add = () => {
    if (selling === null || problem) return;
    onAdd(sellingAt(line, round2(selling)));
  };

  return (
    <Modal
      open
      title={<div className={MODAL_TITLE}>{`Add ${name} to selling as well?`}</div>}
      onCancel={onClose}
      width={420}
      destroyOnHidden
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>No, buying only</Button>
          <Button type="primary" disabled={selling === null || !!problem} onClick={add}>
            Add to selling
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <div className="text-[13px] text-slate-500">
          Buying: <span className="font-medium text-slate-900 tabular-nums">{fmtMoney(buying, line.currency)}</span>
          {per}
        </div>
        <label className="flex items-center gap-3">
          <span className={`w-28 shrink-0 ${LABEL_TEXT}`}>Markup</span>
          <DecimalInput
            ref={markupInput}
            className="!w-full"
            aria-label="Markup %"
            suffix="%"
            status={problem ? "error" : undefined}
            precision={2}
            value={markup}
            onChange={changeMarkup}
            onPressEnter={add}
          />
        </label>
        <label className="flex items-center gap-3">
          <span className={`w-28 shrink-0 ${LABEL_TEXT}`}>or lump sum</span>
          <InputNumber
            className="!w-full"
            aria-label="Markup lump sum"
            prefix="+"
            status={problem ? "error" : undefined}
            suffix={line.currency}
            precision={2}
            parser={moneyInputParser}
            value={lump}
            onChange={changeLump}
            onPressEnter={add}
          />
        </label>
        <label className="flex items-center gap-3">
          <span className={`w-28 shrink-0 ${LABEL_TEXT}`}>Selling</span>
          <InputNumber
            className="!w-full"
            aria-label="Selling amount"
            suffix={line.currency}
            min={0}
            precision={2}
            parser={moneyInputParser}
            value={selling}
            onChange={fromSelling}
            onPressEnter={add}
          />
        </label>
        {problem && (
          <div role="alert" className="text-[12px] text-red-600">
            {problem}: a markup goes down to -100 %, a sum to the buying amount.
          </div>
        )}
      </div>
    </Modal>
  );
}

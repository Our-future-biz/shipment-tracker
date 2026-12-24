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
    // For the same containers as the buying: without its type it would be charged for all of them.
    ...(line.basis === "container" && line.containerType ? { containerType: line.containerType } : {}),
    ...(line.basis === "container" && line.containerLines ? { containerLines: line.containerLines } : {}),
  };
  return withRate(selling, rate, line.value ?? 0);
}

/** Why an amount can't be the selling price: below 0, by a markup under -100 % or a sum off it larger than the buying. */
export const sellingProblem = (selling: number | null): string | null => (selling !== null && selling < 0 ? "The selling price would be below 0" : null);

// How soon after the dialog opens a click is still the second of a double click.
const DOUBLE_CLICK_MS = 500;

const nameOf = (line: CostLine) => (line.description ?? "").trim() || line.type;

interface AddToSellingDialogProps {
  // The buying line that just got its amount.
  line: CostLine;
  // The other lines the same pick of a tariff made: sold with it, all at one markup %. Never with `change`.
  others?: readonly CostLine[];
  // The selling lines these take the place of: made from the buying before the pick.
  replaced?: readonly CostLine[];
  // It is sold already, by this line: only whether its price follows the new buying is asked, starting
  // from the markup % it had (null when that can't be told).
  change?: { selling: CostLine; markup: number | null };
  onAdd: (selling: CostLine[]) => void;
  onClose: () => void;
}

// Asked when a buying line gets its amount: whether the charge goes to selling as well, and with
// what markup - in %, or as a lump sum on top. The selling amount can be typed instead; each of
// the three follows the one typed. A line charged per W/M, per container or per chargeable kg is marked up per unit.
// Asked too when a tariff is picked again on a line that is sold already (`change`): its price stays
// unless the user changes it here.
export function AddToSellingDialog({ line, others = [], replaced = [], change, onAdd, onClose }: AddToSellingDialogProps) {
  const buying = lineRate(line);
  const per = perBasisText(line.basis);
  const formerMarkup = change?.markup ?? null;
  const kept = formerMarkup === null ? null : round2(buying * (1 + formerMarkup / 100));
  const [markup, setMarkup] = useState<number | null>(formerMarkup === null ? null : round2(formerMarkup));
  const [lump, setLump] = useState<number | null>(kept === null ? null : round2(kept - buying));
  const [selling, setSelling] = useState<number | null>(kept);
  const all = [line, ...others];
  const several = others.length > 0;
  const name = several ? `these ${all.length} lines` : nameOf(line);
  const markupInput = useRef<GetRef<typeof InputNumber>>(null);

  // The second click of a double click on "Use" lands on this dialog: it does not answer it.
  const openedAt = useRef(0);
  useEffect(() => {
    openedAt.current = Date.now();
  }, []);
  const justOpened = () => Date.now() - openedAt.current <= DOUBLE_CLICK_MS;
  const close = () => {
    if (!justOpened()) onClose();
  };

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
    if (selling === null || problem || justOpened()) return;
    onAdd(several ? all.map((l) => sellingFromBuying(l, markup ?? 0)) : [sellingAt(line, round2(selling))]);
  };

  return (
    <Modal
      open
      title={<div className={MODAL_TITLE}>{change ? `Change the selling price of ${name} too?` : `Add ${name} to selling as well?`}</div>}
      onCancel={close}
      width={420}
      destroyOnHidden
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={close}>{change ? "Keep the selling price" : "No, buying only"}</Button>
          <Button type="primary" disabled={selling === null || !!problem} onClick={add}>
            {change ? "Change the selling price" : "Add to selling"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <div className="text-[13px] text-slate-500">
          {several ? (
            all.map((l, i) => (
              <div key={i}>
                {nameOf(l)}: <span className="font-medium text-slate-900 tabular-nums">{fmtMoney(lineRate(l), l.currency)}</span>
                {perBasisText(l.basis)}
              </div>
            ))
          ) : (
            <>
              Buying: <span className="font-medium text-slate-900 tabular-nums">{fmtMoney(buying, line.currency)}</span>
              {per}
            </>
          )}
          {replaced.length > 0 && (
            <div>
              {replaced.length === 1 ? "The selling line" : "The selling lines"} from before the tariff (
              {replaced.map((l) => `${fmtMoney(lineRate(l), l.currency)}${perBasisText(l.basis)}`).join(", ")}) {replaced.length === 1 ? "is" : "are"} replaced.
            </div>
          )}
          {change && (
            <div>
              Selling now: <span className="font-medium text-slate-900 tabular-nums">{fmtMoney(lineRate(change.selling), change.selling.currency)}</span>
              {perBasisText(change.selling.basis)}. {kept === null ? "It stays unless you set a new price here." : "Below is the price with the same markup on the new buying."}
            </div>
          )}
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
        {/* A sum on top, or one selling price, is of one line: several share the % only. */}
        {!several && (
          <>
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
          </>
        )}
        {problem && (
          <div role="alert" className="text-[12px] text-red-600">
            {problem}: a markup goes down to -100 %{several ? "" : ", a sum to the buying amount"}.
          </div>
        )}
      </div>
    </Modal>
  );
}

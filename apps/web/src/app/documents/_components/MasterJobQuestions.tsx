"use client";

import { useState } from "react";
import { Alert, Button, Checkbox } from "antd";
import { HINT, REF } from "@/styles/ui";
import { MASTER_BOL } from "../_lib/preAlertMadeAlready";
import { choiceTitle, startsChosen } from "../_lib/preAlertHouses";

// What a reading asks about the master job before anything is written to it.

interface SharedMasterBolAlertProps {
  masterBol: string;
  /** The other master jobs that have it. */
  numbers: string[];
  /** The master job it would be saved to. */
  target: string;
  confirmed: boolean;
  onConfirm: (confirmed: boolean) => void;
}

/** The Master B/L ticked is on another master job: saved to this one too only on the user's word. */
export function SharedMasterBolAlert({ masterBol, numbers, target, confirmed, onConfirm }: SharedMasterBolAlertProps) {
  return (
    <Alert
      className="mb-3"
      type="warning"
      showIcon
      message={`Master B/L ${masterBol} is on ${numbers.join(", ")} already`}
      description={
        <>
          <p className="mt-0 mb-1">Check that {target} is the right master job, or untick the Master B/L number.</p>
          <Checkbox checked={confirmed} onChange={(e) => onConfirm(e.target.checked)}>
            Save it to {target} as well
          </Checkbox>
        </>
      }
    />
  );
}

interface BookingOnMasterJobAlertProps {
  booking: string;
  /** The master jobs that have it. */
  numbers: string[];
  disabled: boolean;
  onUse: (mczNumber: string) => void;
  onCreateNew: () => void;
}

/** The booking read has its master job already: the user takes it, or says that a new one is meant. */
export function BookingOnMasterJobAlert({ booking, numbers, disabled, onUse, onCreateNew }: BookingOnMasterJobAlertProps) {
  return (
    <Alert
      className="mb-3"
      type="warning"
      showIcon
      message={`Booking ${booking} is on ${numbers.join(", ")} already`}
      description={
        <>
          <p className="mt-0 mb-2">Nothing is written until you choose.</p>
          <div className="flex flex-wrap gap-2">
            {numbers.map((number) => (
              <Button key={number} type="primary" size="small" disabled={disabled} onClick={() => onUse(number)}>
                Write into {number}
              </Button>
            ))}
            <Button size="small" className="max-w-full !h-auto !whitespace-normal" disabled={disabled} onClick={onCreateNew}>
              Create a new master job anyway
            </Button>
          </div>
        </>
      }
    />
  );
}

interface HouseChoiceCardProps {
  /** The House B/Ls to choose from: their place in the reading and what was read. */
  houses: { index: number; house: Readonly<Record<string, string>> }[];
  /** The master job's own Master B/L; "" when none is known. */
  target: string;
  masterJob: string;
  /** Nothing goes to the master job yet, so at least one house is chosen. */
  needsOne: boolean;
  /** The master job was only found by this reading: the ones chosen may go on a new one instead. */
  offersNew: boolean;
  onBack: () => void;
  onChoose: (chosen: ReadonlySet<number>, onNew: boolean) => void;
}

/** The House B/Ls name different Master B/Ls: the user picks the ones that belong on this master job, or on a new one. */
export function HouseChoiceCard({ houses, target, masterJob, needsOne, offersNew, onBack, onChoose }: HouseChoiceCardProps) {
  const [chosen, setChosen] = useState<ReadonlySet<number>>(() => new Set(houses.filter((h) => startsChosen(h.house, target)).map((h) => h.index)));
  const toggle = (index: number) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  return (
    <>
      <Alert
        className="mb-3"
        type="warning"
        showIcon
        message={choiceTitle(houses.map((h) => h.house))}
        description={`${
          offersNew
            ? `This pre-alert has a master job already: ${masterJob}${target ? ` (Master B/L ${target})` : ""}. Tick the ones that belong together and put them on it, or on a new master job.`
            : `Tick the ones that belong on ${masterJob}${target ? ` (Master B/L ${target})` : ""}.`
        } No shipment is made of the others: read them again for their own master job.`}
      />
      <ul className="m-0 mb-3 p-0 list-none border border-slate-200 rounded-lg">
        {houses.map(({ index, house }) => (
          <li key={index} className="px-3 py-2 border-b border-slate-100 last:border-b-0">
            <Checkbox checked={chosen.has(index)} onChange={() => toggle(index)}>
              <span className={REF}>{house["House BoL Number"] || `House B/L ${index + 1}`}</span>
              <span className={`ml-2 ${HINT}`}>
                {house[MASTER_BOL]?.trim() ? `Master B/L ${house[MASTER_BOL].trim()}` : "names no Master B/L"}
                {house.Consignee ? ` · ${house.Consignee}` : ""}
              </span>
            </Checkbox>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onBack}>Back</Button>
        {offersNew ? (
          <>
            <Button className="max-w-full !h-auto !whitespace-normal" onClick={() => onChoose(chosen, false)}>
              {chosen.size === 0 ? "Go on without them" : `Put ${chosen.size} of ${houses.length} on ${masterJob}`}
            </Button>
            <Button type="primary" className="max-w-full !h-auto !whitespace-normal" disabled={chosen.size === 0} onClick={() => onChoose(chosen, true)}>
              Put {chosen.size} of {houses.length} on a new master job
            </Button>
          </>
        ) : (
          <Button type="primary" disabled={needsOne && chosen.size === 0} onClick={() => onChoose(chosen, false)}>
            Go on with {chosen.size} of {houses.length}
          </Button>
        )}
      </div>
    </>
  );
}

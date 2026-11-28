"use client";

import { VEHICLE_LATER, type ConfirmDraft } from "../_lib/publicOrder";
import { PORTAL_INPUT, PORTAL_LABEL } from "../_lib/portalStyles";
import { Bi } from "./Bi";

interface ConfirmDetailsFieldsProps {
  draft: ConfirmDraft;
  onChange: (d: ConfirmDraft) => void;
  /** Our carrier conditions to accept (D27); null while none are set */
  conditions: { version: number; text: string } | null;
}

// What the haulier gives at Confirm (Owl Council 3, C5 · H8, D27): the truck, the trailer, the driver
// and the driver's phone - asked here, no longer typed by our staff - and, once we have our own
// carrier conditions, their acceptance (the version is kept).
export const ConfirmDetailsFields = ({ draft, onChange, conditions }: ConfirmDetailsFieldsProps) => {
  const set = <K extends keyof ConfirmDraft>(key: K, value: ConfirmDraft[K]) => onChange({ ...draft, [key]: value });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "SPZ tahače / vozidla", en: "Truck plate" }} />
          </span>
          <input className={PORTAL_INPUT} autoCapitalize="characters" value={draft.tractorPlate} onChange={(e) => set("tractorPlate", e.target.value)} />
        </label>
        <label className="block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "SPZ návěsu (je-li)", en: "Trailer plate (if any)" }} />
          </span>
          <input className={PORTAL_INPUT} autoCapitalize="characters" value={draft.trailerPlate} onChange={(e) => set("trailerPlate", e.target.value)} />
        </label>
        <label className="block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "Jméno řidiče", en: "Driver's name" }} />
          </span>
          <input className={PORTAL_INPUT} value={draft.driverName} onChange={(e) => set("driverName", e.target.value)} />
        </label>
        <label className="block">
          <span className={PORTAL_LABEL}>
            <Bi text={{ cs: "Telefon řidiče", en: "Driver's phone" }} />
          </span>
          <input className={PORTAL_INPUT} inputMode="tel" placeholder="+420 777 123 456" value={draft.driverPhone} onChange={(e) => set("driverPhone", e.target.value)} />
        </label>
      </div>
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" className="mt-[3px]" checked={draft.vehicleLater} onChange={(e) => set("vehicleLater", e.target.checked)} />
        <span>
          <Bi text={VEHICLE_LATER} />
        </span>
      </label>
      {conditions && (
        <div className="flex flex-col gap-2">
          <details className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[13px]">
            <summary className="cursor-pointer font-semibold text-slate-800">
              <Bi text={{ cs: `Naše přepravní podmínky (verze ${conditions.version})`, en: `Our carrier conditions (version ${conditions.version})` }} />
            </summary>
            <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap text-slate-700">{conditions.text}</div>
          </details>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-[3px]" checked={draft.acceptConditions} onChange={(e) => set("acceptConditions", e.target.checked)} />
            <span>
              <Bi text={{ cs: `Souhlasím s přepravními podmínkami (verze ${conditions.version})`, en: `I accept the carrier conditions (version ${conditions.version})` }} />
            </span>
          </label>
        </div>
      )}
    </div>
  );
};

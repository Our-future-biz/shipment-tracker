"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "antd";
import { AppModal } from "@/components/AppModal";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { handoverProblem, ID_LAST_MAX, plateCheck, plateCheckEach, startPlate, type HandoverForm } from "../gate-log/_lib/releaseProof";
import { SignaturePad } from "./SignaturePad";

export type HandoverInput = { driver: string; plate: string; idLast: string; signature: string; plateReason?: string };

// The WH release asks who takes the cargo (Owl Council 2, C12): the driver's name, the truck's plate,
// the last digits of the driver's ID document and the driver's signature on the screen. The plate is
// compared with the trucks announced for the pick-up; another truck takes the cargo only with the
// reason. Everything is kept on the record with the release. `onRelease` rejects to keep the dialog
// open (the server's refusal is shown by the caller).
export function HandoverModal({
  open,
  title,
  description,
  announced,
  announcedEach,
  notedEach,
  releasing,
  onClose,
  onRelease,
}: {
  open: boolean;
  title: string;
  description: string;
  /** The trucks announced for the pick-up (announcedPlatesOf). */
  announced: string[];
  /**
   * A release of several records to one driver: the trucks announced for each (Test Council S5-17). The
   * plate is then compared record by record, as the server compares it - a truck announced for one of
   * them is not thereby announced for the others.
   */
  announcedEach?: string[][];
  /** The plates noted by hand on each record while none was announced for it (Review 5, M4): another truck says why. */
  notedEach?: string[][];
  releasing: boolean;
  onClose: () => void;
  onRelease: (handover: HandoverInput) => Promise<unknown>;
}) {
  const blank = (): HandoverForm => ({ driver: "", plate: startPlate(announced), idLast: "", signature: "", plateReason: "" });
  const [form, setForm] = useState<HandoverForm>(blank);
  const [error, setError] = useState<string | null>(null);
  const [padKey, setPadKey] = useState(0);
  useEffect(() => {
    if (!open) return;
    setForm(blank());
    setError(null);
    setPadKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new form each time the dialog opens
  }, [open]);
  const set = (patch: Partial<HandoverForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };
  const several = (announcedEach?.length ?? 0) > 1;
  const differs = (announcedEach ? plateCheckEach(form.plate, announcedEach, notedEach) : plateCheck(form.plate, announced)) === "differs";
  const noted = [...new Set((notedEach ?? []).flat())];

  const release = async () => {
    const problem = handoverProblem(form, announced, announcedEach, notedEach);
    if (problem) return setError(problem);
    try {
      await onRelease({
        driver: form.driver.trim(),
        plate: form.plate.trim(),
        idLast: form.idLast.trim().toUpperCase(),
        signature: form.signature,
        ...(differs ? { plateReason: form.plateReason.trim() } : {}),
      });
    } catch {
      // The caller says why; the form stays as typed.
    }
  };

  return (
    <AppModal
      open={open}
      onClose={releasing ? () => undefined : onClose}
      title={title}
      subtitle={description}
      footer={
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={releasing}>
            Cancel
          </Button>
          <Button type="primary" loading={releasing} onClick={release}>
            Release to this driver
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>Driver</span>
          <Input aria-label="Driver's name" autoComplete="off" maxLength={100} value={form.driver} onChange={(e) => set({ driver: e.target.value })} placeholder="Name and surname" />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_TEXT}>Plate</span>
            <Input aria-label="Truck's plate" autoComplete="off" maxLength={20} value={form.plate} onChange={(e) => set({ plate: e.target.value.toUpperCase() })} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_TEXT}>ID, last digits</span>
            <Input aria-label="Last digits of the driver's ID document" autoComplete="off" maxLength={ID_LAST_MAX} value={form.idLast} onChange={(e) => set({ idLast: e.target.value.toUpperCase() })} placeholder="e.g. 1234" />
          </label>
        </div>
        <span className={HINT}>
          {announced.length === 0
            ? noted.length === 0
              ? "No truck was announced for this pick-up: the plate is kept as typed."
              : differs
                ? `No truck was announced, and this is not the truck noted on the record (${noted.join(", ")}).`
                : `No truck was announced; the record notes ${noted.join(", ")}.`
            : differs
              ? several
                ? `Not the truck announced for every selected record (announced: ${announced.join(", ")}).`
                : `Not the truck announced (${announced.join(", ")}).`
              : `Announced: ${announced.join(", ")}.`}
        </span>
        {differs && (
          <label className="flex flex-col gap-1.5">
            <span className={LABEL_TEXT}>Why another truck</span>
            <Input.TextArea aria-label="Why another truck takes the cargo" rows={2} maxLength={300} value={form.plateReason} onChange={(e) => set({ plateReason: e.target.value })} placeholder="e.g. The haulier sent a replacement truck - confirmed by phone" />
          </label>
        )}
        <div className="flex flex-col gap-1.5">
          <span className={LABEL_TEXT}>Driver&apos;s signature</span>
          <SignaturePad key={padKey} onChange={(signature) => set({ signature })} />
        </div>
        {error && (
          <p className="m-0 text-[13px] text-red-600" role="alert">
            {error}
          </p>
        )}
      </div>
    </AppModal>
  );
}

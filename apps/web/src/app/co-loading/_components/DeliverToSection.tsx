"use client";

import { Input } from "antd";
import { useCoLoadingDeliverTo } from "@/hooks/useCoLoadingServices";
import { apiErrorMessage } from "@/lib/api";
import { useMessages } from "@/lib/toast";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { ChangedMeanwhile } from "./ChangedMeanwhile";
import { SettingsPane } from "./SettingsPane";
import { useMeanwhileForm } from "./useMeanwhileForm";

/** The most characters the server keeps (lib/coLoadingSettings DELIVER_TO_MAX). */
const MAX = 500;

// Where customers bring their cargo for a service (Council Outlay 19, S4): every booking confirmation of the service gives it.
// Set once by a manager; while it is empty the confirmations leave it out, and the window that writes them says so.
export function DeliverToSection({ service }: { service: { id: string; name: string; direction?: string | null; deliverTo?: string } }) {
  const save = useCoLoadingDeliverTo(service.id);
  const message = useMessages();
  const stored = service.deliverTo ?? "";
  const edited = useMeanwhileForm<{ deliverTo: string }>(true, { deliverTo: stored }, true);
  const { deliverTo } = edited.form;

  const handleSave = async () => {
    try {
      const { service: kept } = await save.mutateAsync({ deliverTo, expected: edited.shown.deliverTo });
      message.success(deliverTo.trim() ? `Saved: where cargo for "${service.name}" is delivered` : `Booking confirmations of "${service.name}" no longer say where to deliver`);
      // As the server keeps it, without the spaces at its ends: the next save says it showed that.
      edited.saved({ deliverTo: kept.deliverTo ?? "" });
    } catch (err) {
      message.error(apiErrorMessage(err));
      edited.refused(apiErrorMessage(err));
    }
  };

  return (
    <SettingsPane
      id="deliver"
      title="Deliver cargo to"
      subtitle={`Where customers bring their cargo for "${service.name}", as the booking confirmations say it.`}
      unsaved={edited.unsaved}
      saving={save.isPending}
      canSave={deliverTo.trim() !== edited.shown.deliverTo}
      onSave={() => void handleSave()}
      onUndo={edited.restart}
    >
      <div className="flex flex-col gap-6">
        <label className="flex max-w-[460px] flex-col gap-1.5">
          <span className={LABEL_TEXT}>Address and opening hours</span>
          <Input.TextArea aria-label="Where cargo is delivered to" rows={5} maxLength={MAX} showCount value={deliverTo} placeholder={"Warehouse name\nStreet and number\nPostcode, city\nMon–Fri 8:00–16:00"} onChange={(e) => edited.set({ deliverTo: e.target.value })} />
        </label>
        <ChangedMeanwhile now={edited.changed.map(() => `It is now: ${stored.replace(/\n/g, ", ") || "empty"}`)} />
        <p className={`${HINT} m-0`}>
          {(service.direction ?? "").toLowerCase() === "import" ? "For an import service this is the agent's warehouse at origin. " : ""}
          Customers read it as you type it here, in Czech messages too. Left empty, the confirmations say nothing about it.
        </p>
      </div>
    </SettingsPane>
  );
}

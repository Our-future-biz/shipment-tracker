"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert, Spin } from "antd";
import { useToast } from "@/lib/toast";
import { useWarehouse } from "@/hooks/useWarehouse";
import { useGateLog, useGateMovement, useGateMovementByTask } from "@/hooks/useGateLog";
import { usePositionSection, type SentWhat } from "@/hooks/useWarehouseConceptSection";
import type { interfaces } from "@/lib/api/client";
import { WarehouseTab } from "@/app/warehouse-concept/_components/shipmentPart/WarehouseTab";
import { sectionSaveError } from "@/app/warehouse-concept/_components/shipmentPart/JobExtras";
import { errorMessage } from "../../gate-log/_lib/gate";
import { linesTotals, parseLines } from "../../_lib/cargoCompare";
import { useUnsavedGuard } from "../../_lib/useUnsavedGuard";
import { missingRecordText } from "../../_lib/loadFailure";
import { HeaderStrip } from "../remeasurement/HeaderStrip";
import { CargoComparison } from "../remeasurement/CargoComparison";
import { RemeasureLines } from "../remeasurement/RemeasureLines";
import { SaveBar } from "../remeasurement/SaveBar";
import { MarkSentModal, NotesAndSent, SENT_LABEL } from "../remeasurement/NotesAndSent";
import { SendToSupplierModal } from "../remeasurement/SendToSupplierModal";
import { lastFailedAttempt, useSupplierEmails } from "@/hooks/useSupplierEmail";
import { emailedTo, useWarehouseSettings, type SupplierKind } from "@/hooks/useWarehouseSettings";
import { ExceptionsBlock } from "../remeasurement/ExceptionsBlock";
import { ReleaseReadiness } from "../remeasurement/ReleaseReadiness";
import { Worklist } from "../remeasurement/Worklist";
import { useJobDraft } from "../remeasurement/useJobDraft";
import { useWarehouseShipment } from "@/hooks/useWarehouseShipment";
import { informedText } from "@/lib/informOperations";
import { LINK, MODAL_TITLE, REF } from "@/styles/ui";
import { BackButton } from "@/components/BackLink";

// Remeasurement / Release: the warehouse's work on one POSITION — linked to a shipment or
// stand-alone. Opened from the Job no. in Positions (?position=<task id>), from "Shipment Details"
// on the gate job, or from "Edit in Warehouse" in Shipments (?shipment=<shipment id>, resolved to
// the shipment's position). With nothing open it lists what waits for remeasurement or release.
export function RemeasurementTab({ shipmentId, positionId, onBack }: { shipmentId: string | null; positionId: string | null; onBack: () => void }) {
  if (!shipmentId && !positionId) return <Worklist />;
  return <Resolve shipmentId={shipmentId} positionId={positionId} onBack={onBack} />;
}

function Resolve({ shipmentId, positionId, onBack }: { shipmentId: string | null; positionId: string | null; onBack: () => void }) {
  const { tasks, isLoading, isError } = useWarehouse();
  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  // Without the positions it cannot tell whether one exists: say so, not "not found".
  if (isError && !tasks.length) {
    return (
      <div className="flex items-center gap-2 text-slate-500">
        <BackButton onClick={onBack}>Worklist</BackButton> Could not load the warehouse positions — reload the page.
      </div>
    );
  }
  const task = positionId ? tasks.find((t) => t.id === positionId || t.taskId === positionId) : tasks.find((t) => t.shipmentId === shipmentId);
  if (task) return <PositionPart key={task.id} task={task} onBack={onBack} />;
  // A shipment with no warehouse position keeps its own Shipment Details, as before.
  if (shipmentId) return <ShipmentOnlyPart shipmentId={shipmentId} onBack={onBack} />;
  return (
    <div className="flex items-center gap-2 text-slate-500">
      <BackButton onClick={onBack}>Worklist</BackButton> Warehouse position not found — it may have been removed.
    </div>
  );
}

function PositionPart({ task, onBack }: { task: interfaces.WarehouseConceptTaskItem; onBack: () => void }) {
  const toast = useToast();
  const live = useGateLog();
  const listed = live.movements.find((mv) => mv.warehouseTaskId === task.id);
  // Not in the live Gate Log (cargo gone more than 30 days, or the record archived): read it by its position.
  const older = useGateMovementByTask(task.id, !live.isLoading && !live.isError && !listed);
  const { movement: detail, applyRemeasured } = useGateMovement(listed?.id ?? older.movement?.id);
  const m = detail ?? listed ?? older.movement ?? undefined;
  const movementsLoading = live.isLoading || (!listed && older.isLoading);
  const movementsError = live.isError || (!listed && older.isError);

  const { data: shipmentData } = useWarehouseShipment(task.shipmentId);
  const shipment = shipmentData?.shipment ?? null;

  const section = usePositionSection(task.id, "job");
  const draft = useJobDraft(section.data);
  useUnsavedGuard(draft.count > 0);
  const [markWhat, setMarkWhat] = useState<SentWhat | null>(null);
  // Supplier e-mail: a type that is on in Warehouse settings is sent; the others are recorded only.
  const [sendWhat, setSendWhat] = useState<SupplierKind | null>(null);
  const { settings } = useWarehouseSettings();
  const { emails } = useSupplierEmails(task.id);
  const recipients = { vgm: emailedTo(settings, "vgm"), survey: emailedTo(settings, "survey"), remeasurement: emailedTo(settings, "remeasurement") };
  const failed = { vgm: lastFailedAttempt(emails, "vgm"), survey: lastFailedAttempt(emails, "survey"), remeasurement: lastFailedAttempt(emails, "remeasurement") };

  const saved = linesTotals(parseLines(section.data.remeasure_rows));
  const savedRemeasured = saved.pieces || saved.kg || saved.cbm ? saved : null;

  const blocked =
    draft.invalidLines > 0
      ? "Some lines have a value that is not a number — re-enter it first"
      : draft.notesConflict || draft.linesConflict
        ? "Someone else saved meanwhile — choose which version to keep first"
        : null;

  const save = async () => {
    const changes = draft.changes();
    if (!changes.length) return;
    try {
      await section.saveKeys(changes);
      draft.saved(changes);
      toast.success("Saved");
    } catch (e) {
      toast.error(sectionSaveError(e));
    }
  };

  // Inform Operations also posts the notice to the shipment's chat; the answer says whom it tagged.
  const mark = (what: SentWhat, note: string) =>
    section
      .markSent({ what, note })
      .then((res) => {
        if (what !== "inform_operations") return toast.success(`${SENT_LABEL[what]} marked as sent — logged`);
        const told = informedText(res.tagged);
        return told.level === "warning" ? toast.warning(told.text) : toast.success(told.text);
      })
      .catch((e) => {
        toast.error(errorMessage(e, "Failed to record it"));
        throw e;
      });

  if (section.isLoading || movementsLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <HeaderStrip task={task} m={m} shipment={shipment} remeasured={savedRemeasured} onBack={onBack} />
      {section.isError && <Alert type="error" showIcon message="The Shipment Details of this position could not be read — reload the page." />}
      {!m &&
        (movementsError ? (
          <Alert type="error" showIcon message="The Gate Log could not be read, so the gate figures, exceptions and release are not shown — reload the page." />
        ) : (
          <Alert type="info" showIcon message="This position has no gate record yet — the gate figures, exceptions and release show once it has one." />
        ))}

      <CargoComparison
        m={m}
        shipment={shipment}
        rows={draft.rows}
        linesUnsaved={draft.linesChanged}
        data={section.data}
        sectionVersion={section.version}
        informing={section.isMarking}
        onInform={() => setMarkWhat("inform_operations")}
        onMarkRemeasurementSent={() => (recipients.remeasurement ? setSendWhat("remeasurement") : setMarkWhat("remeasurement"))}
        remeasurementEmailed={!!recipients.remeasurement}
        applying={applyRemeasured.isPending}
        linked={!!task.shipmentId}
        // A job section that could not be read says nothing of what was told: not printed as if none was.
        declaredAsTold={section.isError ? { state: "unread", figures: null } : section.declaredAsTold}
        applyRemeasured={(version) =>
          applyRemeasured
            .mutateAsync(version)
            .then(() => toast.success("Gate figures set from the remeasurement — logged on the gate record"))
            .catch((e) => {
              toast.error(errorMessage(e, "Failed to use the remeasured figures"));
              throw e;
            })
        }
      />

      <RemeasureLines draft={draft} />
      <NotesAndSent draft={draft} data={section.data} onMark={setMarkWhat} onSend={setSendWhat} emailedTo={recipients} failed={failed} m={m} />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        <ExceptionsBlock m={m} />
        <ReleaseReadiness m={m} />
      </div>

      <SaveBar count={draft.count} saving={section.isSaving} blocked={blocked} onSave={save} onDiscard={draft.discard} />
      <MarkSentModal what={markWhat} saving={section.isMarking} onClose={() => setMarkWhat(null)} onSubmit={mark} m={m} />
      <SendToSupplierModal taskId={task.id} what={sendWhat} onClose={() => setSendWhat(null)} onMarkSent={(what, note) => mark(what, note)} />
    </div>
  );
}

// A shipment that is not (or no longer) a warehouse position: its own Shipment Details, kept on
// the shipment as before positions owned them.
function ShipmentOnlyPart({ shipmentId, onBack }: { shipmentId: string; onBack: () => void }) {
  const { data, isLoading, error } = useWarehouseShipment(shipmentId);
  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex items-center gap-2 text-slate-500">
        <BackButton onClick={onBack}>Worklist</BackButton> {missingRecordText(error, "shipment", "Shipment not found.")}
      </div>
    );
  }
  const shipment = data.shipment;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <BackButton onClick={onBack}>Worklist</BackButton>
        <h2 className={`${MODAL_TITLE} ${REF}`}>{shipment.jobNumber}</h2>
        {shipment.customer && <span className="ml-2 text-[13px] text-slate-500">{shipment.customer}</span>}
      </div>
      <Alert
        type="info"
        showIcon
        message={
          <span className="text-xs">
            This shipment is not a warehouse position. Import it in{" "}
            <Link href="/warehouse-concept" className={LINK}>
              Positions → Create new
            </Link>{" "}
            to get the gate figures, exceptions and release here. Its pick-up and PIN are then made on the job&apos;s Warehouse tab → Pick-up.
          </span>
        }
      />
      <WarehouseTab shipment={shipment} />
    </div>
  );
}

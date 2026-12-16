"use client";

import { useState } from "react";
import { Input, Button, Modal } from "antd";
import { CheckCircleFilled, CheckOutlined } from "@ant-design/icons";
import type { Messages } from "@/lib/toast";
import { SectionConflictError, useWarehouseSection } from "@/hooks/useWarehouseConceptSection";
import { apiErrorMessage } from "@/lib/api";
import { SectionCard as Card } from "@/components/SectionCard";
import { formatDate } from "@/lib/date";
import { BTN_BAR_PRIMARY, HINT, LABEL_TEXT } from "@/styles/ui";
import { ImportInstructionsRow } from "./ImportInstructionsRow";
import { rowLine } from "./warehouseUi";

interface JobSectionData {
  notes?: string;
  vgm_sent?: string;
  survey_sent?: string;
  remeasurement_sent?: string;
  inform_operations_sent?: string;
  [key: string]: string | undefined;
}

function asJob(data: unknown): JobSectionData {
  return data && typeof data === "object" ? (data as JobSectionData) : {};
}

// Shipment Details are saved field by field, in Warehouse's job section: a save writes its own field
// only, and only while it still holds what this page showed - so the notes, the remeasured lines and
// the "sent" marks never take each other back. Refused, the section reloads and shows what was saved
// meanwhile (the hook has read it again), and the change is made once more.
const saveFailed = (e: unknown) =>
  e instanceof SectionConflictError ? "Someone else saved this meanwhile: it is shown again. Make your change once more" : `Failed to save: ${apiErrorMessage(e)}`;

// ─── Job Notes ──────────────────────────────────────────────────
export function JobNotes({ ownerId, messageApi }: { ownerId: string; messageApi: Messages }) {
  const { data, saveKeys, isSaving } = useWarehouseSection(ownerId, "job");
  const section = asJob(data);
  const savedNotes = section.notes ?? "";
  // What is typed belongs to the saved text it was typed over; a newly saved text replaces it.
  const [typed, setTyped] = useState({ over: savedNotes, text: savedNotes });
  const notes = typed.over === savedNotes ? typed.text : savedNotes;
  const setNotes = (text: string) => setTyped({ over: savedNotes, text });
  const dirty = notes !== savedNotes;

  return (
    <Card
      title="Notes"
      extra={
        dirty && (
          <Button
            size="small"
            type="primary"
            className={BTN_BAR_PRIMARY}
            loading={isSaving}
            onClick={() =>
              saveKeys([{ key: "notes", value: notes, expected: savedNotes }])
                .then(() => messageApi.success("Saved"))
                .catch((e) => messageApi.error(saveFailed(e)))
            }
          >
            Save
          </Button>
        )
      }
    >
      <Input.TextArea
        autoSize={{ minRows: 4, maxRows: 10 }}
        value={notes}
        placeholder="Warehouse notes…"
        aria-label="Warehouse notes"
        onChange={(e) => setNotes(e.target.value)}
        className="!text-[13px]"
      />
    </Card>
  );
}

// ─── Sent marks (VGM / Survey / Remeasurement) and Import Instructions ───
// Nothing is e-mailed from here: a mark only records that the document was sent outside the app
// (when, and an optional note), as the council review decided for the warehouse.
interface ActionModalState {
  actionKey: string;
  label: string;
  note: string;
}

const ACTIONS = [
  { key: "vgm_sent", label: "VGM" },
  { key: "survey_sent", label: "Survey" },
  { key: "remeasurement_sent", label: "Remeasurement" },
];

function parseActionData(val: string | undefined): { timestamp: string; note?: string } | null {
  if (!val) return null;
  try {
    return JSON.parse(val);
  } catch {
    return { timestamp: val };
  }
}

export function SentMarks({ ownerId, messageApi }: { ownerId: string; messageApi: Messages }) {
  const { data, saveKeys, isSaving } = useWarehouseSection(ownerId, "job");
  const section = asJob(data);
  const [modalState, setModalState] = useState<ActionModalState | null>(null);

  const handleMark = async () => {
    if (!modalState) return;
    const key = modalState.actionKey;
    try {
      // Expected = what this page shows (normally not set), so a second mark from another screen is
      // refused instead of overwriting the first.
      await saveKeys([{ key, value: JSON.stringify({ timestamp: new Date().toISOString(), note: modalState.note }), expected: section[key] ?? "" }]);
      setModalState(null);
      messageApi.success("Marked as sent");
    } catch (e) {
      if (e instanceof SectionConflictError) {
        setModalState(null);
        messageApi.warning(`${modalState.label} was already marked as sent by someone else — reloaded`);
      } else {
        messageApi.error(saveFailed(e));
      }
    }
  };

  return (
    <Card title="Sent to suppliers and customers" bodyClassName="px-4 py-1">
      {/* One row per document: what it is, sent or not (with its note), and Mark as sent while it is not */}
      <ul className="m-0 p-0 list-none">
        {ACTIONS.map((action, i) => {
          const parsed = parseActionData(section[action.key]);
          return (
            <li key={action.key} className={`flex items-center gap-3 min-h-[40px] py-1.5 ${rowLine(i, ACTIONS.length + 1)}`}>
              <span className={`${LABEL_TEXT} w-[120px] shrink-0`}>{action.label}</span>
              <span className="flex-1 min-w-0">
                {parsed ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700">
                      <CheckCircleFilled /> Sent {formatDate(parsed.timestamp)}
                    </span>
                    {parsed.note && <span className={`block truncate ${HINT}`} title={parsed.note}>{parsed.note}</span>}
                  </>
                ) : (
                  <span className="text-[13px] text-slate-400">Not sent</span>
                )}
              </span>
              {!parsed && (
                <button type="button" className={BTN_BAR_PRIMARY} onClick={() => setModalState({ actionKey: action.key, label: action.label, note: "" })}>
                  <CheckOutlined /> Mark {action.label} as sent
                </button>
              )}
            </li>
          );
        })}
        <ImportInstructionsRow shipmentId={ownerId} className={rowLine(ACTIONS.length, ACTIONS.length + 1)} messageApi={messageApi} />
      </ul>

      <Modal
        open={!!modalState}
        title={`Mark ${modalState?.label || ""} as sent`}
        onCancel={() => setModalState(null)}
        footer={[
          <Button key="cancel" onClick={() => setModalState(null)}>Cancel</Button>,
          <Button key="mark" type="primary" onClick={handleMark} loading={isSaving}>Mark as sent</Button>,
        ]}
        destroyOnHidden
      >
        <p className={`${HINT} mt-0 mb-3`}>Nothing is e-mailed — this only records that it was sent outside the app.</p>
        <Input.TextArea placeholder="Add a note..." rows={3} value={modalState?.note || ""} onChange={(e) => modalState && setModalState({ ...modalState, note: e.target.value })} />
      </Modal>
    </Card>
  );
}

"use client";

import { useState } from "react";
import { Input, Button, Modal } from "antd";
import { CheckCircleFilled, CheckOutlined } from "@ant-design/icons";
import type { Messages } from "@/lib/toast";
import { SectionConflictError, usePositionSection, useWarehouseSection } from "@/hooks/useWarehouseSection";
import { useJobPosition } from "@/hooks/useJobPosition";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { SectionCard as Card } from "@/components/SectionCard";
import { formatDate } from "@/lib/date";
import { BTN_BAR_PRIMARY, HINT, LABEL_TEXT } from "@/styles/ui";
import { ImportInstructionsRow } from "./ImportInstructionsRow";
import { rowLine } from "./warehouseUi";
import { SENT_MARKS, sentMarkSave, type SentMark } from "./sentMark";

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
  // Another tab, page or a reload would drop them: asked first, as the pick-up's rows are.
  useUnsavedGuard(dirty, "warehouse-notes");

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
// (who, when, and an optional note), as the council review decided for the warehouse.
interface ActionModalState {
  mark: SentMark;
  note: string;
}

/** A mark as stored; one made before the name was kept has no `by`. */
function parseActionData(val: string | undefined): { timestamp: string; note?: string; by?: string } | null {
  if (!val) return null;
  try {
    return JSON.parse(val);
  } catch {
    return { timestamp: val };
  }
}

export function SentMarks({ ownerId, messageApi }: { ownerId: string; messageApi: Messages }) {
  const { data, saveKeys, isSaving } = useWarehouseSection(ownerId, "job");
  // A job in the warehouse records its sends on its position (sentMark.ts); until that is known, nothing is marked.
  const job = useJobPosition(ownerId);
  const position = usePositionSection(job.position?.id, "job");
  const routeKnown = !job.isLoading && !job.isError;
  const section = asJob(data);
  const { user } = useAuth();
  const [modalState, setModalState] = useState<ActionModalState | null>(null);

  const handleMark = async () => {
    if (!modalState) return;
    const save = sentMarkSave(job.position?.id ?? null, modalState.mark, modalState.note, section[modalState.mark.key], new Date().toISOString(), user?.displayName || user?.email || "");
    try {
      if (save.via === "position") await position.markSent({ what: save.what, note: save.note });
      else await saveKeys([save.change]);
      setModalState(null);
      messageApi.success("Marked as sent");
    } catch (e) {
      if (e instanceof SectionConflictError) {
        setModalState(null);
        messageApi.warning(`${modalState.mark.label} was already marked as sent by someone else — reloaded`);
      } else {
        messageApi.error(saveFailed(e));
      }
    }
  };

  return (
    <Card title="Sent to suppliers and customers" wrapHeader bodyClassName="px-4 py-1">
      {/* One row per document: what it is, sent or not (with its note), and Mark as sent while it is not */}
      <ul className="m-0 p-0 list-none">
        {SENT_MARKS.map((mark, i) => {
          const parsed = parseActionData(section[mark.key]);
          return (
            <li key={mark.key} className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 min-h-[40px] py-1.5 ${rowLine(i, SENT_MARKS.length + 1)}`}>
              <span className={`${LABEL_TEXT} w-[120px] shrink-0`}>{mark.label}</span>
              <span className="flex-1 basis-[150px] min-w-0">
                {parsed ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-emerald-700">
                      <CheckCircleFilled /> Sent {formatDate(parsed.timestamp)}
                      {parsed.by && ` · ${parsed.by}`}
                    </span>
                    {parsed.note && <span className={`block truncate ${HINT}`} title={parsed.note}>{parsed.note}</span>}
                  </>
                ) : (
                  <span className="text-[13px] text-slate-400">Not sent</span>
                )}
              </span>
              {!parsed && (
                <button type="button" className={BTN_BAR_PRIMARY} disabled={!routeKnown} onClick={() => setModalState({ mark, note: "" })}>
                  <CheckOutlined /> Mark {mark.label} as sent
                </button>
              )}
            </li>
          );
        })}
        <ImportInstructionsRow shipmentId={ownerId} className={rowLine(SENT_MARKS.length, SENT_MARKS.length + 1)} messageApi={messageApi} />
      </ul>

      <Modal
        open={!!modalState}
        title={`Mark ${modalState?.mark.label || ""} as sent`}
        onCancel={() => setModalState(null)}
        footer={[
          <Button key="cancel" onClick={() => setModalState(null)}>Cancel</Button>,
          <Button key="mark" type="primary" onClick={handleMark} loading={isSaving || position.isMarking}>Mark as sent</Button>,
        ]}
        destroyOnHidden
      >
        <p className={`${HINT} mt-0 mb-3`}>Nothing is e-mailed — this only records that it was sent outside the app.</p>
        <Input.TextArea placeholder="Add a note..." rows={3} value={modalState?.note || ""} onChange={(e) => modalState && setModalState({ ...modalState, note: e.target.value })} />
      </Modal>
    </Card>
  );
}

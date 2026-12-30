"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { tabOutOfList } from "@/lib/tabOutOfList";
import { Button, Input, Select, Tooltip, type InputRef } from "antd";
import { useMessages } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { ContainerOutlined, PlusOutlined, WarningOutlined } from "@ant-design/icons";
import { RowActionsMenu } from "@/components/RowActionsMenu";
import { CHECK_DIGIT_HINT, CONTAINER_NUMBER_EXAMPLE, CONTAINER_NUMBER_HINT, containerType, containerTypeOptions } from "@/lib/cargo";
import { containerCheckDigitOk, containerNumberInput, isValidContainerNumber, normalizeContainerNumber } from "@/lib/container";
import { containerDifferenceText, differencesOf } from "@/lib/containerDifferences";
import type { MasterJobContainerDifference, MasterJobContainerLine, MasterJobShipmentItem } from "@/hooks/useMasterJobs";
import { useAuth } from "@/lib/auth/AuthContext";
import { isCancelled } from "@/lib/enums";
import { useColumnWidths } from "@/hooks/useColumnWidths";
import { useAskWhileWriting } from "@/hooks/useAskWhileSaving";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { ResizableTh } from "@/components/ResizableTh";
import { EMPTY_STATE, LABEL_TEXT } from "@/styles/ui";
import { CARD_BODY_PADDED, MasterJobCard } from "./MasterJobFields";
import { afterSave, blankContainer, containersSave, containersSavedText, draftChanged, draftOf, isUntouched, rebaseDraft, type ContainersSave, type DraftContainer } from "../_lib/containerDraft";
import { LOCKED_CONTROL, LOCKED_INPUT, LOCKED_ROW, OPEN_ROW_ATTR, lockOnEnter, openOnKey, useOpenRow } from "../_lib/rowLock";

interface MasterJobContainersProps {
  /** Anchor for the summary tile that jumps here. */
  id?: string;
  /** Set on a Full Load, as its freight mode names it (by air "Single Shipment"): the list is read live from the linked shipments' own containers. */
  fullLoadName?: string;
  containers: MasterJobContainerLine[];
  shipments: MasterJobShipmentItem[];
  /** Where a container is not the same on the shipment it was given to: shown under it, nothing is changed by it. */
  differences: readonly MasterJobContainerDifference[];
  /** Answers how the shipments' containers stand after it. */
  onSave: (save: ContainersSave) => Promise<{ containerDifferences?: readonly MasterJobContainerDifference[] }>;
}

// The Container Details table look: column titles over a slate-200 rule, rows split by thin
// slate-100 lines (none under the last row), centred short codes.
const TH = `px-2 pb-2 text-left align-bottom whitespace-nowrap ${LABEL_TEXT} border-b border-slate-200`;
// overflow-hidden: a column dragged narrow clips its field instead of running into the next one.
const TD = "px-2 py-1.5 align-middle text-[13px] text-slate-700 overflow-hidden";

// A field's value as text, for paper only: a field cuts what does not fit it, text goes on to the next line.
const ON_PAPER = "hidden print:block break-words";

// On a button that takes rows away: leaving a number for it says nothing about the number (MJ30-1041).
const DROPS_ROWS = "data-drops-rows";
const messageKey = (rowKey: string) => `master-job-container-number:${rowKey}`;

// Keyed by the master job opened (?open=): what is typed belongs to it, and never goes over to the next one,
// as when the browser's Back opens another on this same tab.
export function MasterJobContainers(props: MasterJobContainersProps) {
  return <ContainersCard key={useSearchParams().get("open") ?? ""} {...props} />;
}

// The containers on the master BL, each assigned to the houses whose cargo it
// carries. Edited as one list and saved together; a save copies every house's
// assigned containers onto that house.
function ContainersCard({ id, fullLoadName, containers, shipments, differences, onSave }: MasterJobContainersProps) {
  const message = useMessages();
  // Column widths the user dragged, kept per user in this browser, as on the Shipments grid.
  const { user } = useAuth();
  const sizing = useColumnWidths(user?.id, "master-job-containers");
  // The draft, and the server's containers it stands on (`base`, what a save is held to). `seen`: the copy last
  // read; a fresh one is worked into the rows, so nothing typed goes away with it (_lib/containerDraft).
  const [edit, setEdit] = useState<{ seen: MasterJobContainerLine[]; base: MasterJobContainerLine[]; rows: DraftContainer[] }>(() => ({
    seen: containers,
    base: containers,
    rows: draftOf(containers),
  }));
  const editRef = useRef(edit);
  editRef.current = edit;
  const draft = edit.rows;
  const setDraft = (next: (rows: DraftContainer[]) => DraftContainer[]) => setEdit((e) => ({ ...e, rows: next(e.rows) }));
  // The rows on their way to the server, null while no save runs.
  const [sending, setSending] = useState<DraftContainer[] | null>(null);
  const saving = sending !== null;
  // Not while a save is on its way: until it is answered nobody knows whether a fresh copy holds it already.
  useEffect(() => {
    const now = editRef.current;
    if (saving || now.seen === containers) return;
    const { rows, lost } = rebaseDraft(now.rows, now.base, containers);
    setEdit({ seen: containers, base: containers, rows });
    if (lost.length > 0) message.warning(`Somebody else changed the containers meanwhile. ${lost.join(". ")}.`);
  }, [containers, saving, message]);

  // A new row nobody typed into is left out of the save and is no change. A saved row stays in
  // even when emptied (it then needs a number): only Delete takes a container off.
  const lines = draft.filter((c) => !isUntouched(c));
  const dirty = draftChanged(draft, edit.base);
  // Reload, a link, Back, and whatever asks confirmLeave: they ask before the changes are lost.
  // What is being saved is not lost by another tab or page of the app; closing or reloading the page may stop it.
  useUnsavedGuard(dirty && draft !== sending, "master-job-containers");
  useAskWhileWriting(saving, "master-job-containers");
  // The master job needs every container's number, each once (the server refuses the save
  // otherwise): what is wrong with a row's number, shown on it, keeps Save off.
  const numbers = lines.map((c) => normalizeContainerNumber(c.containerNumber));
  const listedTwice = (n: string) => numbers.indexOf(n) !== numbers.lastIndexOf(n);
  const numberProblem = (c: DraftContainer): string | undefined => {
    if (isUntouched(c)) return undefined;
    const n = normalizeContainerNumber(c.containerNumber);
    if (!n) return `Enter the container number: ${CONTAINER_NUMBER_HINT}`;
    if (!isValidContainerNumber(n)) return CONTAINER_NUMBER_HINT;
    if (listedTwice(n)) return "This container is already in the list";
    return undefined;
  };
  const canSave = dirty && lines.every((c) => !numberProblem(c));
  // A Full Load keeps its containers on its shipments only: one with no shipment has nowhere to be saved.
  const needsShipment = (c: DraftContainer) => !!fullLoadName && !isUntouched(c) && c.shipmentIds.length === 0;

  // A row with a valid number is locked: a double-click, Enter or F2 (or ⋯ > Edit) opens it, and a click
  // elsewhere, Tab out of it or Enter locks it again. A row still being typed stays open.
  const { openKey, open, close } = useOpenRow();
  const houseOptions = shipments.map((s) => ({ value: s.id, label: isCancelled(s.status) ? `${s.jobNumber} (Cancelled)` : s.jobNumber }));
  const [typeQuery, setTypeQuery] = useState("");
  const typeOptions = useMemo(() => containerTypeOptions(typeQuery), [typeQuery]);

  // The number field that takes the cursor after the next render: a row just added, or opened by ⋯ > Edit.
  const numberInputs = useRef(new Map<string, InputRef>());
  const focusNumber = useRef<string | null>(null);
  useEffect(() => {
    const key = focusNumber.current;
    if (!key) return;
    focusNumber.current = null;
    numberInputs.current.get(key)?.focus({ cursor: "end" });
  });

  const handleChange = (key: string, patch: Partial<MasterJobContainerLine>) =>
    setDraft((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const addRow = () => {
    const line = blankContainer();
    focusNumber.current = line.key;
    setDraft((rows) => [...rows, line]);
  };

  // Leaving a number that is unfinished, or already in the list, says why Save stays off.
  const warned = useRef(new Set<string>());
  const warnNumber = (c: DraftContainer) => {
    const n = normalizeContainerNumber(c.containerNumber);
    if (!n) return;
    const content = !isValidContainerNumber(n)
      ? `Container number "${n}" is not valid — it must be 4 letters and 7 digits, e.g. ${CONTAINER_NUMBER_EXAMPLE}`
      : listedTwice(n)
        ? `Container ${n} is listed twice`
        : null;
    if (!content) return;
    warned.current.add(c.key);
    message.error({ key: messageKey(c.key), content });
  };
  // It goes with what it was about: the number put right, the row deleted or discarded, the card left (MJ30-1041, MJ30-1050).
  const wrongKeys = lines.filter(numberProblem).map((c) => c.key);
  useEffect(() => {
    for (const key of warned.current) {
      if (wrongKeys.includes(key)) continue;
      warned.current.delete(key);
      message.destroy(messageKey(key));
    }
  });
  useEffect(() => {
    const keys = warned.current;
    return () => keys.forEach((key) => message.destroy(messageKey(key)));
  }, [message]);

  const handleSave = async () => {
    const unassigned = lines.filter(needsShipment).map((c) => normalizeContainerNumber(c.containerNumber));
    if (unassigned.length > 0) {
      message.error(
        `A ${fullLoadName} master job keeps its containers on its shipments: assign ${unassigned.join(", ")} to a shipment or delete ${unassigned.length === 1 ? "it" : "them"}. Nothing was saved`,
      );
      return;
    }
    const sent = draft;
    const save = containersSave(sent, edit.base);
    setSending(sent);
    try {
      const { containerDifferences } = await onSave(save);
      setEdit((e) => ({ ...e, ...afterSave(e.rows, sent, save) }));
      message.success(containersSavedText(save.containers, containerDifferences));
    } catch (err) {
      message.error(`Saving the containers failed: ${apiErrorMessage(err)}`);
    } finally {
      setSending(null);
    }
  };

  return (
    <MasterJobCard
      id={id}
      // a table, as Container Details has it: the card's full padding
      bodyClassName={CARD_BODY_PADDED}
      icon={<ContainerOutlined />}
      title={`Containers (${lines.length})`}
      actions={
        <>
          {dirty && (
            <Button
              size="small"
              className="print:hidden"
              {...{ [DROPS_ROWS]: "" }}
              onClick={() => setDraft(() => draftOf(edit.base))}
              disabled={saving}
            >
              Discard
            </Button>
          )}
          <Button size="small" type="primary" className="print:hidden" onClick={handleSave} disabled={!canSave} loading={saving}>
            Save containers
          </Button>
        </>
      }
    >
      <div className="relative">
        {/* Add container: the small "+" laid over the header row's right end, above the rows' "⋯". */}
        <Tooltip title="Add container">
          <Button
            size="small"
            type="primary"
            icon={<PlusOutlined className="text-[11px]" />}
            aria-label="Add container"
            onClick={addRow}
            className="!absolute -top-1 right-[7px] z-10 !w-[22px] !h-[22px] !min-w-0 !p-0 print:!hidden"
          />
        </Tooltip>
        <div className="overflow-x-auto print:overflow-visible">
          {/* Fixed columns, so a column dragged to a width of its own (ResizableTh) keeps exactly that width. */}
          <table className="w-full min-w-[760px] print:min-w-0 table-fixed border-collapse">
            <thead>
              <tr>
                <ResizableTh sizing={sizing} k="containerNumber" className={`${TH} overflow-hidden text-ellipsis w-[190px] print:!w-[22%] print:whitespace-normal`}>Container Number</ResizableTh>
                <ResizableTh sizing={sizing} k="sealNumber" className={`${TH} overflow-hidden text-ellipsis w-[160px] print:!w-[24%] print:whitespace-normal !text-center`}>Seal Number</ResizableTh>
                <ResizableTh sizing={sizing} k="type" className={`${TH} overflow-hidden text-ellipsis w-[150px] print:!w-[16%] print:whitespace-normal !text-center`}>Container Type</ResizableTh>
                <ResizableTh sizing={sizing} k="shipments" className={`${TH} overflow-hidden text-ellipsis print:!w-auto print:whitespace-normal`}>Assigned Shipments</ResizableTh>
                {/* The actions column: the "+" above lies over it. */}
                <th className={`${TH} w-9 print:hidden`} />
              </tr>
            </thead>
            <tbody>
              {draft.map((c, i) => {
                const key = c.key;
                const problem = numberProblem(c);
                const checkDigitOk = containerCheckDigitOk(c.containerNumber);
                const locked = openKey !== key && !!c.containerNumber.trim() && !problem && !needsShipment(c);
                // As the server has it: the row's number may be typed anew here.
                const differs = c.was ? differencesOf(differences, c.was.containerNumber) : [];
                // It stays assigned here, but is said to be deleted there wherever the shipment is named, on paper too.
                const deletedOn = new Set(differs.filter((d) => d.removed).map((d) => d.shipmentId));
                const options = deletedOn.size === 0 ? houseOptions : houseOptions.map((o) => (deletedOn.has(o.value) ? { ...o, label: `${o.label} (deleted there)` } : o));
                return (
                <Fragment key={key}>
                <tr
                  {...(locked ? {} : { [OPEN_ROW_ATTR]: "" })}
                  // The field double-clicked takes the cursor.
                  onDoubleClick={locked ? (e) => open(key, e) : undefined}
                  // A row being typed in is the open one, so it stays open when its number turns valid.
                  onFocus={locked ? undefined : () => openKey !== key && open(key)}
                  onKeyDown={locked ? openOnKey((e) => open(key, e)) : lockOnEnter(close)}
                  title={locked ? "Double-click to edit (Enter or F2 in a field)" : undefined}
                  className={`${i < draft.length - 1 && differs.length === 0 ? "border-b border-slate-100" : ""} ${locked ? LOCKED_ROW : ""}`}
                >
                  <td className={TD}>
                    {locked ? (
                      // Text, where the open row's field puts it, with the check-digit warning after the number.
                      <span className="inline-flex h-7 items-center pl-2 text-slate-900">
                        {c.containerNumber}
                        {!checkDigitOk && (
                          <Tooltip title={CHECK_DIGIT_HINT}>
                            <WarningOutlined className="ml-1 text-amber-600" aria-label={CHECK_DIGIT_HINT} />
                          </Tooltip>
                        )}
                      </span>
                    ) : (
                      <Tooltip title={problem ?? (checkDigitOk ? "" : CHECK_DIGIT_HINT)} open={problem || !checkDigitOk ? undefined : false}>
                        <Input
                          ref={(el) => {
                            if (el) numberInputs.current.set(key, el);
                            else numberInputs.current.delete(key);
                          }}
                          size="small"
                          placeholder={CONTAINER_NUMBER_EXAMPLE}
                          value={c.containerNumber}
                          // Red: unfinished, missing or listed twice, and Save stays off. Amber: the check digit does not fit.
                          status={problem ? "error" : checkDigitOk ? undefined : "warning"}
                          aria-label="Container number"
                          onChange={(e) => handleChange(key, { containerNumber: containerNumberInput(e.target.value, c.containerNumber) })}
                          onBlur={(e) => {
                            // Off to the row's own menu, or to Discard: the row may be about to go.
                            const to = e.relatedTarget;
                            if (to?.closest(`[${DROPS_ROWS}]`) || (to?.closest("button") && e.currentTarget.closest("tr")?.contains(to))) return;
                            warnNumber(c);
                          }}
                        />
                      </Tooltip>
                    )}
                  </td>
                  <td className={TD}>
                    <Input
                      size="small"
                      readOnly={locked}
                      className={`text-center print:!hidden ${locked ? LOCKED_INPUT : ""}`}
                      value={c.sealNumber}
                      aria-label="Seal number"
                      onChange={(e) => handleChange(key, { sealNumber: e.target.value })}
                    />
                    <span className={`${ON_PAPER} text-center`}>{c.sealNumber}</span>
                  </td>
                  <td className={TD}>
                    {/* Container Details' grouped types, narrowed by typing; picked from the list only. */}
                    <Select
                      size="small"
                      className={`w-full [&_.ant-select-selection-item]:!text-center [&_.ant-select-selection-placeholder]:!text-center [&_.ant-select-selection-search-input]:!text-center ${locked ? LOCKED_CONTROL : ""}`}
                      open={locked ? false : undefined}
                      tabIndex={locked ? -1 : undefined}
                      showSearch
                      filterOption={false}
                      onSearch={setTypeQuery}
                      onFocus={() => setTypeQuery("")}
                      value={containerType(c.type) || undefined}
                      placeholder={locked ? undefined : "Select..."}
                      aria-label="Container type"
                      onKeyDown={tabOutOfList}
                      options={typeOptions}
                      popupMatchSelectWidth={180}
                      onChange={(type: string) => {
                        setTypeQuery("");
                        handleChange(key, { type });
                      }}
                    />
                  </td>
                  <td className={TD}>
                    <Select
                      size="small"
                      mode="multiple"
                      status={needsShipment(c) ? "error" : undefined}
                      title={needsShipment(c) ? `On a ${fullLoadName} every container needs a shipment` : undefined}
                      className={`w-full print:!hidden ${locked ? LOCKED_CONTROL : ""}`}
                      open={locked ? false : undefined}
                      tabIndex={locked ? -1 : undefined}
                      value={c.shipmentIds}
                      placeholder={locked ? undefined : shipments.length ? "Pick shipments" : "Link shipments first"}
                      aria-label="Assigned shipments"
                      onKeyDown={tabOutOfList}
                      options={options}
                      // Typed text finds the job number shown, not the id behind it.
                      optionFilterProp="label"
                      onChange={(shipmentIds) => handleChange(key, { shipmentIds })}
                    />
                    <span className={ON_PAPER}>{options.filter((o) => c.shipmentIds.includes(o.value)).map((o) => o.label).join(", ")}</span>
                  </td>
                  {/* The row's menu works on a locked row too, without opening it; Edit opens it. */}
                  <td className={`${TD} text-center print:hidden`} onDoubleClick={(e) => e.stopPropagation()}>
                    <RowActionsMenu
                      label={`Actions for container ${c.containerNumber.trim() || i + 1}`}
                      onEdit={
                        locked
                          ? () => {
                              focusNumber.current = key;
                              open(key);
                            }
                          : undefined
                      }
                      onDelete={() => setDraft((rows) => rows.filter((r) => r.key !== key))}
                    />
                  </td>
                </tr>
                {differs.length > 0 && (
                  <tr className={i < draft.length - 1 ? "border-b border-slate-100" : ""}>
                    <td colSpan={5} className="px-4 pb-1.5 text-[12px] text-amber-700 break-words">
                      Different on the shipment - {differs.map((d) => containerDifferenceText(d)).join("; ")}
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
          {draft.length === 0 && (
            <div className={EMPTY_STATE}>
              {fullLoadName ? "The linked shipments have no containers yet." : "No containers on this master job yet."}
            </div>
          )}
        </div>
      </div>
    </MasterJobCard>
  );
}

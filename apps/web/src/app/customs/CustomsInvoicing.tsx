"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Spin } from "antd";
import { useToast } from "@/lib/toast";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { apiErrorMessage } from "@/lib/api";
import { isLeavingApp } from "@/lib/confirmLeave";
import { CURRENCIES } from "@/lib/enums";
import { AppCard } from "@/components/AppCard";
import { ConfirmModal } from "@/components/ConfirmModal";
import { PreviewButton } from "@/components/PreviewButton";
import { GridHeader, GridInput, GridSelect } from "@/app/invoicing/_components/gridControls";
import { type ShipmentItem } from "@/hooks/useShipments";
import { unsavedField, useCustomsInvoicing } from "@/hooks/useCustomsInvoicing";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { EMPTY, HINT, ICON_BTN_GHOST, INPUT, LABEL_TEXT } from "@/styles/ui";
import { CustomsInvoicePreview } from "./CustomsInvoicePreview";
import { amountInBox, money, normaliseAmount } from "@/lib/money";
import { alsoOnText, customsInvoiceDocument, type CustomsInvoiceDocument, customsTotal, rateNote } from "./_lib/customsInvoice";
import { type CustomsDraft, type CustomsDrafts, draftKey, draftState, savedText, withoutDrafts } from "./_lib/customsDrafts";

// Offered in the Category field; any other text can be typed in as well.
const CUSTOMS_CATEGORIES = ["Customs clearance", "Duty", "VAT", "T1 document", "Other"];

const TEMPLATE = "grid-cols-[minmax(180px,2fr)_84px_minmax(110px,1fr)_32px]";
// On a phone a line takes two rows, the category above the rest: all four beside each other are wider than the card.
const PHONE_TEMPLATE = "max-md:grid-cols-[84px_minmax(0,1fr)_32px]";

// The category field, in the look of the grid's own fields beside it (GridInput, GridSelect): INPUT.
const inputClass = `${INPUT} w-full`;

interface LineRow {
  id: string;
  category: string;
  currency: string;
  value: string;
}

const LABELS = { category: "Category", currency: "Currency", value: "Value" };
const labelOf = ({ field }: CustomsDraft) => (field === "number" ? "Issued Invoice Number" : LABELS[field.part]);
const shownText = ({ field }: CustomsDraft, text: string) => (field !== "number" && field.part === "value" ? amountInBox(text) : text) || "empty";

interface DraftNoteProps {
  draft: CustomsDraft | undefined;
  /** What is saved in the field now. */
  now: string | undefined;
  onTakeTheirs: () => void;
  onSaveMine: () => void;
}

// Under a field whose text is not saved: what someone else saved meanwhile, to choose from, or a way to save it again.
function DraftNote({ draft, now, onTakeTheirs, onSaveMine }: DraftNoteProps) {
  if (!draft || now === undefined) return null;
  const state = draftState(draft, now);
  if (state === "changed") {
    return (
      <div role="alert" className="py-1 text-[13px] text-amber-700 flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
        {labelOf(draft)} was changed meanwhile by someone else. Saved now: {shownText(draft, now)}. Yours, not saved: {shownText(draft, draft.text)}.
        <Button size="small" onClick={onTakeTheirs}>
          Keep the saved one
        </Button>
        <Button size="small" onClick={onSaveMine}>
          Save mine
        </Button>
      </div>
    );
  }
  if (state === "ready" && draft.left) {
    return (
      <div role="alert" className="py-1 text-[13px] text-red-600 flex flex-wrap items-center gap-2">
        {labelOf(draft)} is not saved.
        <Button size="small" onClick={onSaveMine}>
          Save again
        </Button>
      </div>
    );
  }
  return null;
}

interface CustomsInvoicingProps {
  shipment: ShipmentItem;
}

// Invoicing tab of a shipment opened in Customs: lines of Category, Currency and Value,
// one Issued Invoice Number and one total, in one currency, for the whole shipment. Each field saves on its own when it is left.
// What is being typed is kept as a draft over the saved lines, so a save or refetch of
// another field never overwrites it (_lib/customsDrafts).
export function CustomsInvoicing({ shipment }: CustomsInvoicingProps) {
  const toast = useToast();
  const { invoicing, current, loadError, refreshError, retry, isRetrying, addLine, isAdding, updateLine, deleteLine, isDeleting, setIssuedInvoiceNumber, setCurrency, isSettingCurrency, readNow } =
    useCustomsInvoicing(shipment.id);

  const [drafts, setDrafts] = useState<CustomsDrafts>({});
  const [toDelete, setToDelete] = useState<LineRow | null>(null);
  const [doc, setDoc] = useState<CustomsInvoiceDocument | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [isOpening, setIsOpening] = useState(false);

  // The drafts as they are this moment: a field changed and left in one go, or a save answered, is not drawn yet.
  const latest = useRef<CustomsDrafts>({});
  const changeDrafts = (next: CustomsDrafts) => {
    latest.current = next;
    setDrafts(next);
  };
  const setDraft = (draft: CustomsDraft) => changeDrafts({ ...latest.current, [draftKey(draft.field)]: draft });
  const dropDraft = (key: string) => changeDrafts(withoutDrafts(latest.current, (d) => draftKey(d.field) === key));

  const isOpen = useRef(true);
  // One save of a field at a time: what is typed meanwhile is sent after it, against what it saved.
  const saving = useRef(new Map<string, { text: string; done: Promise<void> }>());

  const send = async (key: string, draft: CustomsDraft): Promise<void> => {
    const { field, text, seen } = draft;
    try {
      if (field === "number") await setIssuedInvoiceNumber({ text, seen });
      else {
        const sent = field.part === "value" ? (normaliseAmount(text) ?? "") : text;
        await updateLine({ id: field.lineId, part: field.part, text: sent, seen, label: labelOf(draft), typed: text });
      }
      const typed = latest.current[key];
      if (!typed) return;
      if (typed.text === text) dropDraft(key);
      else setDraft({ ...typed, seen: savedText(current(), field) ?? typed.seen });
    } catch {
      // Why is said by the hook; the text stays, marked as not saved.
      const typed = latest.current[key];
      if (typed) setDraft({ ...typed, left: true });
    }
  };

  // A field that was left. Only what the person changed is sent; an amount that can't be read is not.
  const commit = async (key: string): Promise<void> => {
    const running = saving.current.get(key);
    if (running) {
      await running.done;
      const typed = latest.current[key];
      return typed && typed.text !== running.text ? commit(key) : undefined;
    }
    const draft = latest.current[key];
    if (!draft) return;
    const now = savedText(current(), draft.field);
    if (now === undefined) {
      dropDraft(key);
      toast.error(`${unsavedField(labelOf(draft), draft.text)}: the line was deleted meanwhile by someone else`);
      return;
    }
    const state = draftState(draft, now);
    if (state === "same") return dropDraft(key);
    if (state !== "ready") {
      setDraft({ ...draft, left: true });
      // The choice is offered under the field; with the tab gone, it is said with what was typed.
      if (state === "changed" && !isOpen.current) toast.error(`${unsavedField(labelOf(draft), draft.text)}: it was changed meanwhile by someone else`);
      if (state === "unreadable") toast.error(`"${draft.text}" is not an amount — use e.g. 1 250,50`);
      return;
    }
    const done = send(key, draft).finally(() => saving.current.delete(key));
    saving.current.set(key, { text: draft.text, done });
    await done;
  };

  const handleChange = (field: CustomsDraft["field"], text: string) => {
    const before = latest.current[draftKey(field)];
    setDraft({ ...before, field, text, seen: before?.seen ?? savedText(current(), field) ?? "" });
  };
  const handleLeave = (field: CustomsDraft["field"]) => void commit(draftKey(field));

  const noteFor = (field: CustomsDraft["field"]) => {
    const key = draftKey(field);
    const now = savedText(invoicing, field);
    return (
      <DraftNote
        key={key}
        draft={drafts[key]}
        now={now}
        onTakeTheirs={() => dropDraft(key)}
        // The person has seen what is there now, and writes over it.
        onSaveMine={() => {
          const draft = latest.current[key];
          if (!draft || now === undefined) return;
          setDraft({ ...draft, seen: now });
          void commit(key);
        }}
      />
    );
  };

  const unsaved = Object.values(drafts).filter((d) => {
    const now = savedText(invoicing, d.field);
    return now !== undefined && draftState(d, now) !== "same";
  });
  // What could not be saved is lost only when the person says so.
  useUnsavedGuard(unsaved.some((d) => d.left), "customs-invoicing");
  // A reload or closing asks also about what is being typed or is on its way.
  const hasUnsaved = unsaved.length > 0;
  useEffect(() => {
    if (!hasUnsaved) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (isLeavingApp()) return;
      e.preventDefault();
      // Older browsers need a return value to show the question.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [hasUnsaved]);

  // The browser's Back takes the tab away without the field being left first: what was typed is saved then.
  const saveTyped = useRef(() => {});
  saveTyped.current = () => {
    for (const [key, draft] of Object.entries(latest.current)) if (!draft.left) void commit(key);
  };
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
      saveTyped.current();
    };
  }, []);

  const rows = useMemo<LineRow[]>(
    () =>
      (invoicing?.lines ?? []).map((l) => {
        const text = (part: keyof typeof LABELS) => drafts[draftKey({ lineId: l.id, part })]?.text ?? l[part] ?? "";
        return { id: l.id, category: text("category"), currency: text("currency"), value: text("value") };
      }),
    [invoicing, drafts],
  );

  // An amount that can't be read is left out of the total.
  const total = useMemo(
    () =>
      customsTotal(
        rows.flatMap((r) => {
          const v = normaliseAmount(r.value);
          return v ? [{ category: r.category, currency: r.currency, value: Number(v) }] : [];
        }),
        invoicing?.conversion,
      ),
    [rows, invoicing?.conversion],
  );
  const hasAmounts = rows.some((r) => normaliseAmount(r.value));
  const totalNote = [total.problem && `${total.problem}.`, rateNote(total) && `${rateNote(total)}${total.kept ? ", kept since the invoice got its number" : ""}.`, total.warning].filter(Boolean).join(" ");
  const unreadable = rows.filter((r) => normaliseAmount(r.value) === null).length;

  if (loadError) {
    return (
      <Alert
        type="error"
        showIcon
        message={`Could not load the customs invoicing: ${loadError}`}
        action={
          <Button size="small" loading={isRetrying} onClick={retry}>
            Retry
          </Button>
        }
      />
    );
  }

  if (!invoicing) {
    return (
      <div className="flex items-center justify-center py-20">
        <Spin />
      </div>
    );
  }

  const readDocument = async () => {
    const now = await readNow();
    return customsInvoiceDocument(now.invoicing, now.shipment);
  };

  // The preview shows what is saved, read at this moment: never what is only typed here, nor an older reading.
  const openPreview = async () => {
    setIsOpening(true);
    try {
      await Promise.all(Object.keys(latest.current).map(commit));
      if (Object.keys(latest.current).length > 0) {
        toast.error("Something on this tab is not saved: correct it or save it again, then preview");
        return;
      }
      setDoc(await readDocument());
      setPreviewOpen(true);
    } catch (e) {
      toast.error(`Could not read the customs invoice for the preview: ${apiErrorMessage(e)}`);
    } finally {
      setIsOpening(false);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    try {
      await deleteLine(toDelete.id);
      changeDrafts(withoutDrafts(latest.current, (d) => d.field !== "number" && d.field.lineId === toDelete.id));
    } catch {
      // Why is said by the hook.
    }
    setToDelete(null);
  };

  const issuedNumber = drafts.number?.text ?? invoicing.issuedInvoiceNumber;
  const alsoOn = invoicing.numberAlsoOn ?? [];

  return (
    <div className="flex flex-col gap-5">
      {refreshError && (
        <Alert
          type="error"
          showIcon
          message={`Could not read the customs invoicing again, what is shown may be old: ${refreshError}`}
          action={
            <Button size="small" loading={isRetrying} onClick={retry}>
              Retry
            </Button>
          }
        />
      )}
      <AppCard
        title="Customs Invoicing"
        extra={
          <div className="flex items-center gap-2">
            {/* The app's eye. The invoice is drawn by the app from the saved lines, not a stored file,
                so it opens its own preview (CustomsInvoicePreview), not the file preview. */}
            <PreviewButton fileName="the customs invoice" disabled={isOpening} onClick={() => void openPreview()} />
            <Button size="small" icon={<PlusOutlined />} loading={isAdding} onClick={() => addLine({ currency: "CZK" })}>
              Add line
            </Button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <p className={`${HINT} m-0`}>No lines yet. Add one with “Add line”.</p>
        ) : (
          <section>
            <datalist id="customs-invoice-categories">
              {CUSTOMS_CATEGORIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <div className="max-md:hidden">
              <GridHeader template={TEMPLATE} columns={["Category", "Cur.", "Value", ""]} />
            </div>
            {rows.map((row) => (
              <div key={row.id} className="py-[2px] max-md:py-2 border-b border-slate-100">
                <div className={`grid ${TEMPLATE} ${PHONE_TEMPLATE} items-center gap-1`}>
                  <input
                    type="text"
                    list="customs-invoice-categories"
                    value={row.category}
                    onChange={(e) => handleChange({ lineId: row.id, part: "category" }, e.target.value)}
                    onBlur={() => handleLeave({ lineId: row.id, part: "category" })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    }}
                    placeholder="Choose or type a category"
                    className={`${inputClass} max-md:col-span-3`}
                  />
                  <GridSelect
                    value={row.currency}
                    // A currency the app doesn't offer is shown as it is, not as the first one of the list.
                    options={(CURRENCIES as readonly string[]).includes(row.currency) ? CURRENCIES : [row.currency, ...CURRENCIES]}
                    onChange={(v) => {
                      handleChange({ lineId: row.id, part: "currency" }, v);
                      handleLeave({ lineId: row.id, part: "currency" });
                    }}
                  />
                  <GridInput
                    value={row.value}
                    onChange={(v) => handleChange({ lineId: row.id, part: "value" }, v)}
                    onBlur={() => handleLeave({ lineId: row.id, part: "value" })}
                    placeholder="0.00"
                    className={normaliseAmount(row.value) === null ? "!border-red-400 !text-red-600" : ""}
                  />
                  <button
                    type="button"
                    aria-label="Delete line"
                    onClick={() => setToDelete(row)}
                    className={`${ICON_BTN_GHOST} hover:!text-red-600 hover:!bg-red-50`}
                  >
                    <DeleteOutlined />
                  </button>
                </div>
                {(["category", "currency", "value"] as const).map((part) => noteFor({ lineId: row.id, part }))}
              </div>
            ))}
          </section>
        )}
      </AppCard>

      <AppCard title="Issued Invoice">
        <div className="flex items-center gap-3 flex-wrap">
          <label htmlFor="customs-issued-number" className={LABEL_TEXT}>
            Issued Invoice Number:
          </label>
          <input
            id="customs-issued-number"
            value={issuedNumber}
            onChange={(e) => handleChange("number", e.target.value)}
            onBlur={() => handleLeave("number")}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            placeholder="—"
            className={`${INPUT} w-56`}
          />
          <div className="ml-auto flex items-center gap-4 flex-wrap text-[13px]">
            <span className="text-slate-500">Total:</span>
            {/* The one currency the invoice is added up in, whatever its lines are in. */}
            <span className="w-20">
              <GridSelect
                label="Invoice currency"
                value={total.currency}
                disabled={isSettingCurrency || !invoicing.conversion}
                options={(CURRENCIES as readonly string[]).includes(total.currency) ? CURRENCIES : [total.currency, ...CURRENCIES]}
                onChange={(currency) => setCurrency({ currency, seen: total.currency })}
              />
            </span>
            {total.amount === null || !hasAmounts ? <span className={EMPTY}>—</span> : <span className="text-slate-900 font-semibold tabular-nums">{money(total.amount)}</span>}
            {unreadable > 0 && (
              <span className="text-red-600">
                ({unreadable} {unreadable === 1 ? "amount" : "amounts"} not readable, left out)
              </span>
            )}
          </div>
        </div>
        {totalNote && <div className={`pt-2 text-right text-[13px] ${total.problem || total.warning ? "text-amber-700" : "text-slate-500"}`}>{totalNote}</div>}
        {noteFor("number")}
        {alsoOn.length > 0 && !drafts.number && <div className="pt-2 text-[13px] text-amber-700">{alsoOnText(alsoOn)}</div>}
      </AppCard>

      <ConfirmModal
        open={!!toDelete}
        danger
        title="Delete this line?"
        description={
          toDelete ? `${toDelete.category.trim() || "No category"}, ${toDelete.value.trim() ? `${toDelete.currency} ${amountInBox(toDelete.value)}` : "no value"}. It can't be brought back.` : ""
        }
        confirmLabel="Delete"
        loading={isDeleting}
        onConfirm={() => void handleDelete()}
        onClose={() => setToDelete(null)}
      />

      {doc && (
        <CustomsInvoicePreview
          open={previewOpen}
          doc={doc}
          readAgain={readDocument}
          onChanged={setDoc}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dayjs from "dayjs";
import { Alert, Checkbox, DatePicker, Input, Segmented, Tooltip } from "antd";
import { CheckOutlined, CloseOutlined, DollarOutlined, EditOutlined, LinkOutlined, RollbackOutlined } from "@ant-design/icons";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { SupplierPicker, type SupplierValue } from "@/components/SupplierPicker";
import { apiErrorMessage } from "@/lib/api";
import { businessToday, formatDate, SHORT_DATE_FORMATS } from "@/lib/date";
import { LEAVE_TEXT } from "@/lib/confirmLeave";
import { amountsText } from "@/lib/amounts";
import { useToast } from "@/lib/toast";
import { useSupplierInvoiceActions, type PayableDetail, type SupplierInvoiceDetails } from "@/hooks/useSupplierInvoices";
import { useAuth } from "@/lib/auth/AuthContext";
import { useUsers } from "@/hooks/useUsers";
import { isDetailsManager } from "@/lib/shipmentEditRule";
import { BTN, BTN_DANGER, BTN_PRIMARY, HINT, LABEL_TEXT, TEXTAREA } from "@/styles/ui";
import { badAmounts, changedSince, detailWarnings, detailsChanges, detailsOf, rebased } from "../_lib/detailsForm";
import type { interfaces } from "@/lib/api/client";
import { actionsFor, MIN_REASON, paidDayProblem, reasonOk, type ActionState, type PayableInvoice, type Viewer } from "../_lib/payables";

// What can be done to a supplier invoice, in its drawer. Approve, refuse, take back, paid and the supplier link
// are for managers (D5, D8, D11, D13); the details are anyone's while it waits for approval. Each sends the
// version the user saw. The server checks everything again and says why when it refuses.

type NotCollected = interfaces.NotCollectedItem;
type Form = "refuse" | "takeBackApproval" | "markPaid" | "takeBackPayment" | "link" | "details" | null;

function ActionButton({ state, icon, label, onClick, active, danger }: { state: ActionState; icon: ReactNode; label: string; onClick: () => void; active?: boolean; danger?: boolean }) {
  if (!state.shown) return null;
  const button = (
    <button
      type="button"
      disabled={!!state.blocked}
      onClick={onClick}
      aria-pressed={active}
      className={`${BTN} ${active ? "!border-indigo-500 !bg-indigo-50 !text-indigo-700" : ""} ${danger && !active ? "hover:!text-red-700" : ""}`}
    >
      {icon}
      {label}
    </button>
  );
  // A disabled button says why on hover; the span takes the hover, as a disabled button fires no events.
  return state.blocked ? (
    <Tooltip title={state.blocked}>
      <span className="inline-flex">{button}</span>
    </Tooltip>
  ) : (
    button
  );
}

/** Tells the drawer whether a form holds something typed, so closing it asks first; nothing once the form is gone. */
function useTyped(typed: boolean, onTyped: (typed: boolean) => void) {
  useEffect(() => {
    onTyped(typed);
    return () => onTyped(false);
  }, [typed, onTyped]);
}

type OnTyped = { onTyped: (typed: boolean) => void };

function FormBox({ children }: { children: ReactNode }) {
  return <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col gap-3">{children}</div>;
}

function ReasonForm({ label, explain, saveLabel, danger, saving, onSave, onCancel, onTyped }: {
  label: string;
  explain: ReactNode;
  saveLabel: string;
  danger?: boolean;
  saving: boolean;
  onSave: (reason: string) => void;
  onCancel: () => void;
} & OnTyped) {
  const [reason, setReason] = useState("");
  useTyped(!!reason.trim(), onTyped);
  return (
    <FormBox>
      <div className={HINT}>{explain}</div>
      <label className="block">
        <span className={`block ${LABEL_TEXT} mb-1`}>{label}</span>
        <textarea autoFocus rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} aria-label={label} className={`${TEXTAREA} w-full resize-y`} />
        {reason.length > 0 && !reasonOk(reason) && <span className="text-[12px] text-amber-700">At least {MIN_REASON} characters</span>}
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={saving || !reasonOk(reason)} onClick={() => onSave(reason.trim())} className={danger ? BTN_DANGER : BTN_PRIMARY}>
          {saveLabel}
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </FormBox>
  );
}

function PaidForm({ invoice, notCollected, saving, onSave, onCancel, onTyped }: { invoice: PayableInvoice; notCollected: readonly NotCollected[]; saving: boolean; onSave: (day: string, uncollected: boolean) => void; onCancel: () => void } & OnTyped) {
  const today = businessToday();
  const [day, setDay] = useState(today);
  useTyped(day !== today, onTyped);
  const problem = paidDayProblem(day, today, invoice);
  // Money collected for the agent that the consignee has not paid yet: a manager can pay it on all the same (Council Outlay 18, M1).
  const [anyway, setAnyway] = useState(false);
  const waits = notCollected.length > 0;
  return (
    <FormBox>
      <div className={HINT}>
        Notes the day the accounting system paid it, for the whole invoice. Nothing is sent to the bank: the app mirrors what was paid. Its lines on the jobs are
        marked paid with it.
      </div>
      <label className="flex flex-col">
        <span className={`${LABEL_TEXT} mb-1`}>Paid on</span>
        <DatePicker
          allowClear={false}
          format={SHORT_DATE_FORMATS}
          value={day ? dayjs(day) : null}
          onChange={(d) => setDay(d ? d.format("YYYY-MM-DD") : "")}
          // Not after today, nor before it was received: the server refuses both. As bounds, not disabledDate,
          // so the month and year panels stay open for the days in between.
          minDate={invoice.paidNotBefore ? dayjs(invoice.paidNotBefore) : undefined}
          maxDate={dayjs(today)}
          className="w-[160px]"
          aria-label="Paid on"
        />
        {problem && <span className="text-[12px] text-amber-700 mt-1">{problem}</span>}
      </label>
      {waits && (
        <Checkbox checked={anyway} onChange={(e) => setAnyway(e.target.checked)}>
          The consignee has not paid us yet: mark it paid all the same
        </Checkbox>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={saving || !!problem || (waits && !anyway)} onClick={() => onSave(day, waits)} className={BTN_PRIMARY}>
          Mark paid on {formatDate(day)}
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </FormBox>
  );
}

function LinkForm({ invoice, saving, onSave, onCancel, onTyped }: { invoice: PayableInvoice; saving: boolean; onSave: (supplierCustomerId: string) => void; onCancel: () => void } & OnTyped) {
  // Starts from the name as written on the lines, so the matches come at once.
  const [value, setValue] = useState<SupplierValue>({ name: invoice.vendor || invoice.supplier, supplierCustomerId: null });
  useTyped(!!value.supplierCustomerId, onTyped);
  return (
    <FormBox>
      <div className={HINT}>
        Pick the supplier from the Customer Database: its payment terms, VAT checks and the duplicate check then apply. The invoice&apos;s lines on the jobs are linked
        with it.
      </div>
      <div className="max-w-[360px]">
        <SupplierPicker value={value} onChange={setValue} size="middle" ariaLabel="Supplier from the Customer Database" placeholder="Search the suppliers" />
        {value.name.trim() && !value.supplierCustomerId && <div className="mt-1 text-[12px] text-amber-700">Pick a company from the list: a typed name is not linked</div>}
      </div>
      <div className="flex gap-2">
        <button type="button" disabled={saving || !value.supplierCustomerId} onClick={() => value.supplierCustomerId && onSave(value.supplierCustomerId)} className={BTN_PRIMARY}>
          Link {value.supplierCustomerId ? value.name : "the supplier"}
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </FormBox>
  );
}

function DetailsForm({ invoice, saving, onSave, onCancel, onTyped }: { invoice: PayableInvoice; saving: boolean; onSave: (details: SupplierInvoiceDetails) => void; onCancel: () => void } & OnTyped) {
  // The invoice as it was when the form was opened: only what is changed from it is sent (_lib/detailsForm).
  const [base, setBase] = useState(() => detailsOf(invoice));
  const [values, setValues] = useState(base);
  const set = (patch: Partial<typeof values>) => setValues((v) => ({ ...v, ...patch }));

  const now = detailsOf(invoice);
  // Someone else changed the details under the open form: said, and taken over before anything is saved.
  const others = changedSince(base, now);
  const takeOver = () => {
    setValues(rebased(values, base, now));
    setBase(now);
  };

  const changes: SupplierInvoiceDetails = detailsChanges(values, base);
  const changed = Object.keys(changes).length > 0;
  const bad = badAmounts(values);
  const warnings = detailWarnings(values, businessToday());
  const positiveCredit = values.kind === "credit_note" && invoice.amounts.some((a) => a.amount > 0);
  useTyped(changed || bad.length > 0, onTyped);

  const dateField = (label: string, value: string, set: (v: string) => void) => (
    <label className="flex flex-col">
      <span className={`${LABEL_TEXT} mb-1`}>{label}</span>
      <DatePicker format={SHORT_DATE_FORMATS} value={value ? dayjs(value) : null} onChange={(d) => set(d ? d.format("YYYY-MM-DD") : "")} className="w-[150px]" aria-label={label} />
    </label>
  );
  const moneyField = (label: string, field: "totalNet" | "vatAmount" | "totalGross") => (
    <label className="flex flex-col">
      <span className={`${LABEL_TEXT} mb-1`}>{label}</span>
      <Input
        value={values[field]}
        onChange={(e) => set({ [field]: e.target.value })}
        status={bad.includes(field) ? "error" : undefined}
        inputMode="decimal"
        className="!w-[140px] text-right tabular-nums"
        aria-label={label}
      />
      {bad.includes(field) && <span className="mt-1 text-[12px] text-red-600">Not an amount</span>}
    </label>
  );

  return (
    <FormBox>
      <div className={HINT}>
        The invoice&apos;s own details as on the document. The amounts of its lines stay in each job&apos;s Costs Breakdown.
        {invoice.status === "approved" && " It is approved: a manager changes it now, and with another total, currency or kind it is approved again."}
      </div>
      {others.length > 0 && !saving && (
        <Alert
          type="warning"
          showIcon
          message={`This invoice changed meanwhile: ${others.join(", ")}`}
          description="Take the new values over: what you typed stays, the other boxes show the invoice as it is now. Then check it and save."
          action={
            <button type="button" onClick={takeOver} className={BTN}>
              Take over
            </button>
          }
        />
      )}
      <div className="flex flex-wrap gap-3">
        {dateField("Issue date", values.issueDate, (issueDate) => set({ issueDate }))}
        {dateField("Due date", values.dueDate, (dueDate) => set({ dueDate }))}
        <label className="flex flex-col">
          <span className={`${LABEL_TEXT} mb-1`}>Kind</span>
          <Segmented
            value={values.kind}
            onChange={(v) => set({ kind: v as PayableInvoice["kind"] })}
            options={[
              { value: "invoice", label: "Invoice" },
              { value: "credit_note", label: "Credit note" },
            ]}
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-3">
        {moneyField("Total without VAT", "totalNet")}
        {moneyField("VAT", "vatAmount")}
        {moneyField("Total with VAT", "totalGross")}
        <label className="flex flex-col w-[120px]">
          <span className={`${LABEL_TEXT} mb-1`}>Currency</span>
          <CurrencyPicker value={values.currency} onChange={(currency) => set({ currency })} ariaLabel="Currency" />
        </label>
      </div>
      {warnings.map((w) => (
        <div key={w} className="text-[12px] text-amber-700">
          {w}
        </div>
      ))}
      {positiveCredit && (
        <div className="text-[12px] text-amber-700">
          Its lines add {amountsText(invoice.amounts)} to the jobs&apos; costs: a credit note takes them off, so give the real cost a minus in each job&apos;s Costs Breakdown.
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" disabled={saving || !changed || bad.length > 0 || others.length > 0} onClick={() => onSave(changes)} className={BTN_PRIMARY}>
          Save details
        </button>
        <button type="button" onClick={onCancel} className={BTN}>
          Cancel
        </button>
      </div>
    </FormBox>
  );
}

interface PayableActionsProps {
  invoice: PayableInvoice;
  /** What it bills of money collected for the agent that the consignee has not paid yet. */
  notCollected: readonly NotCollected[];
  canDecide: boolean;
  /** Whether a form holds something typed: the drawer asks before it is closed */
  onTyped: (typed: boolean) => void;
  /** The lines joined another invoice (its supplier already had one of the number): the drawer goes on with that one */
  onMoved: (invoiceId: string) => void;
}

export function PayableActions({ invoice, notCollected, canDecide, onTyped, onMoved }: PayableActionsProps) {
  const toast = useToast();
  const actions = useSupplierInvoiceActions();
  // Who is looking, and whether another manager could approve what they entered (four eyes, D8).
  const { user } = useAuth();
  const { users, loaded } = useUsers();
  const viewer: Viewer | null =
    user && loaded ? { email: user.email, anotherManager: users.some((u) => isDetailsManager(u.role) && u.id !== user.id) } : null;
  const can = actionsFor(invoice, canDecide, viewer);
  const [form, setForm] = useState<Form>(null);
  const typed = useRef(false);
  const noteTyped = useCallback(
    (value: boolean) => {
      typed.current = value;
      onTyped(value);
    },
    [onTyped],
  );
  // Another action's button takes the open form away: asked first when something is typed in it.
  const toggle = (f: Exclude<Form, null>) => {
    if (typed.current && !window.confirm(LEAVE_TEXT)) return;
    setForm((now) => (now === f ? null : f));
  };

  // One decision at a time: every save button waits while any of them is on its way (each sends the version the
  // user saw, so a second would only be refused as changed meanwhile).
  // Every answer comes back as the invoice now is; a refusal says why (changed meanwhile, a VAT check, four eyes).
  // The ref stops a second click that comes before the button is greyed (it was refused beside the first one's success).
  const running = useRef(false);
  const run = async (act: () => Promise<PayableDetail>, done: string) => {
    if (running.current) return;
    running.current = true;
    try {
      const now = await act();
      setForm(null);
      if (now.invoice.id !== invoice.id) {
        toast.success(`${done}: its lines joined the supplier's invoice ${now.invoice.invoiceNumber}, shown now`);
        onMoved(now.invoice.id);
      } else toast.success(done);
    } catch (e) {
      toast.error(apiErrorMessage(e));
    } finally {
      running.current = false;
    }
  };

  const anything = Object.values(can).some((a) => a.shown);
  if (!anything) {
    return (
      <div className={HINT}>
        {invoice.status === "refused"
          ? "Refused: it stays as it was. The corrected invoice is booked as a new one."
          : invoice.paidOn
            ? "Paid: it stays as it was paid."
            : "Only a manager approves, refuses and marks supplier invoices paid."}
      </div>
    );
  }

  const number = invoice.invoiceNumber || "the invoice";
  const onMasterJob = invoice.lines.some((l) => l.kind === "master_job");
  // A master job's line gives its cost back, but the shares split from it stay on the shipments until it is processed again.
  // Never split, there are none (fault 53). An older server does not say: said as before.
  const sharesStay = onMasterJob && invoice.sharesSplit !== false;
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {can.approve.shown && (
          <ActionButtonPrimary
            state={can.approve}
            saving={actions.pending}
            onClick={() => void run(() => actions.approve.mutateAsync({ invoice }), `Approved: ${number} is to be paid`)}
          />
        )}
        <ActionButton state={can.refuse} icon={<CloseOutlined />} label="Refuse…" danger active={form === "refuse"} onClick={() => toggle("refuse")} />
        <ActionButton state={can.markPaid} icon={<DollarOutlined />} label="Mark paid…" active={form === "markPaid"} onClick={() => toggle("markPaid")} />
        <ActionButton state={can.takeBackApproval} icon={<RollbackOutlined />} label="Take back approval…" active={form === "takeBackApproval"} onClick={() => toggle("takeBackApproval")} />
        <ActionButton state={can.takeBackPayment} icon={<RollbackOutlined />} label="Take back payment…" active={form === "takeBackPayment"} onClick={() => toggle("takeBackPayment")} />
        <ActionButton state={can.linkSupplier} icon={<LinkOutlined />} label={invoice.supplierCustomerId ? "Change supplier…" : "Link supplier…"} active={form === "link"} onClick={() => toggle("link")} />
        <ActionButton state={can.editDetails} icon={<EditOutlined />} label="Edit details…" active={form === "details"} onClick={() => toggle("details")} />
      </div>
      {/* Said in words too, not only on hover: why the one-click Approve is off. */}
      {can.approve.shown && can.approve.blocked && <div className="mt-2 text-[12px] text-amber-700">{can.approve.blocked}</div>}
      {can.markPaid.shown && can.markPaid.blocked && <div className="mt-2 text-[12px] text-amber-700">{can.markPaid.blocked}</div>}

      {form === "refuse" && (
        <ReasonForm
          label="Why it is refused"
          explain={
            <>
              Refusing takes its lines off the jobs: an estimated line goes back to its estimate, any other line goes, and they are kept on the invoice for the
              record. Its number is free again for the corrected invoice. The reason is kept in the invoice&apos;s history; tell the supplier yourself.
              {invoice.claimed && <span className="mt-1 block text-amber-700">Its open claim stays open: settle or withdraw it on the job&apos;s Claim tab.</span>}
              {sharesStay && (
                <span className="mt-1 block text-amber-700">
                  It bills a master job: the shares already split to its shipments keep this cost until the split is processed again: open the master job&apos;s Costs and press Process the split.
                </span>
              )}
            </>
          }
          saveLabel={`Refuse ${number}`}
          danger
          saving={actions.pending}
          onSave={(reason) => void run(() => actions.refuse.mutateAsync({ invoice, reason }), sharesStay ? `Refused: ${number} left the master job. Process the split there again: its shipments still carry their shares` : `Refused: ${number} left the ${onMasterJob ? "master job" : "jobs"}`)}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
      {form === "takeBackApproval" && (
        <ReasonForm
          label="Why the approval is taken back"
          explain="It waits for a manager's approval again."
          saveLabel="Take back the approval"
          saving={actions.pending}
          onSave={(reason) => void run(() => actions.takeBackApproval.mutateAsync({ invoice, reason }), `${number} waits for approval again`)}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
      {form === "takeBackPayment" && (
        <ReasonForm
          label="Why the payment is taken back"
          explain={`For a payment noted by mistake: ${number} and its lines are unpaid again.`}
          saveLabel="Take back the payment"
          saving={actions.pending}
          onSave={(reason) => void run(() => actions.takeBackPayment.mutateAsync({ invoice, reason }), `${number} is unpaid again`)}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
      {form === "markPaid" && (
        <PaidForm
          invoice={invoice}
          notCollected={notCollected}
          saving={actions.pending}
          onSave={(paidOn, uncollected) => void run(() => actions.markPaid.mutateAsync({ invoice, paidOn, uncollected }), `${number} marked paid on ${formatDate(paidOn)}`)}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
      {form === "link" && (
        <LinkForm
          invoice={invoice}
          saving={actions.pending}
          onSave={(supplierCustomerId) => void run(() => actions.linkSupplier.mutateAsync({ invoice, supplierCustomerId }), "Supplier linked")}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
      {form === "details" && (
        <DetailsForm
          invoice={invoice}
          saving={actions.pending}
          onSave={(details) => void run(() => actions.setDetails.mutateAsync({ invoice, details }), "Details saved")}
          onCancel={() => setForm(null)}
          onTyped={noteTyped}
        />
      )}
    </div>
  );
}

/** Approve needs no form: one click, disabled with the reason when it can't be done (not linked, a VAT check). */
function ActionButtonPrimary({ state, saving, onClick }: { state: ActionState; saving: boolean; onClick: () => void }) {
  const button = (
    <button type="button" disabled={!!state.blocked || saving} onClick={onClick} className={BTN_PRIMARY}>
      <CheckOutlined />
      Approve
    </button>
  );
  return state.blocked ? (
    <Tooltip title={state.blocked}>
      <span className="inline-flex">{button}</span>
    </Tooltip>
  ) : (
    button
  );
}

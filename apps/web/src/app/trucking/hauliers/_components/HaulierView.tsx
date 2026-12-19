"use client";

import { btnDefault } from "@/components/buttons";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dayjs from "dayjs";
import { Alert, Button, DatePicker, Input, InputNumber, Select, Spin, Switch, Tooltip } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { LockOutlined, UnlockOutlined } from "@ant-design/icons";
import { SectionCard } from "@/components/SectionCard";
import { HINT, LINK, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDate, businessDateTime } from "@/lib/date";
import { useToast } from "@/lib/toast";
import { useHaulier, useTruckingSettings, type BlockKind, type HaulierDetail, type HaulierUpdate } from "@/hooks/useTrucking";
import { useUnsavedGuard } from "@/app/warehouse/_lib/useUnsavedGuard";
import { TERMS } from "../../_lib/glossary";
import { COST_SPLIT_LABELS, CURRENCIES, companyApprovalText, profileProblems, type LaneDraft } from "../../_lib/hauliers";
import { isTruckingManager, managerOnlyReason } from "../../_lib/roles";
import { HAULIER_CONFLICT_TEXT, followRecord, isVersionConflict, type HeldDraft } from "../../_lib/saveConflict";
import { HaulierIssueList } from "../../_components/HaulierIssueList";
import { HaulierStatusChip } from "../../_components/HaulierStatusChip";
import { TruckingField } from "../../_components/TruckingField";
import { HaulierBankAccounts } from "./HaulierBankAccounts";
import { HaulierBlockDialog } from "./HaulierBlockDialog";
import { HaulierApprovalCard } from "./HaulierApprovalCard";
import { HaulierLanesTable } from "./HaulierLanesTable";
import { HaulierPortalUsers } from "./HaulierPortalUsers";
import { BackLink } from "@/components/BackLink";
import { confirmationNote } from "@/app/customers/_lib/bankConfirmation";
import { sentence } from "../../_lib/format";

type ProfileDraft = Omit<HaulierUpdate, "version" | "preferredLanes"> & { preferredLanes: LaneDraft[] };

const draftOf = (h: HaulierDetail): ProfileDraft => {
  const p = h.profile;
  return {
    insurer: p.insurer,
    insurancePolicyNo: p.insurancePolicyNo,
    insuranceLimit: p.insuranceLimit,
    insuranceCurrency: p.insuranceCurrency,
    insuranceValidTo: p.insuranceValidTo,
    licenceNo: p.licenceNo,
    licenceValidTo: p.licenceValidTo,
    licenceUnlimited: p.licenceUnlimited,
    adrCapable: p.adrCapable,
    vehicleTypes: [...p.vehicleTypes],
    paymentDays: p.paymentDays,
    currency: p.currency,
    vatUnreliable: p.vatUnreliable,
    bankAccountPublished: p.bankAccountPublished,
    // Profiles saved before Phase 6 have no list yet.
    bankAccounts: [...(p.bankAccounts ?? [])],
    vatCheckedAt: p.vatCheckedAt,
    costSplitBasis: p.costSplitBasis,
    notes: p.notes,
    preferredLanes: p.preferredLanes.map((l) => ({ ...l, key: l.id })),
  };
};
const heldOf = (h: HaulierDetail): HeldDraft<ProfileDraft> => ({ draft: draftOf(h), version: h.profile.version });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: c }));
const COST_SPLIT_OPTIONS = (Object.keys(COST_SPLIT_LABELS) as (keyof typeof COST_SPLIT_LABELS)[]).map((k) => ({ value: k, label: COST_SPLIT_LABELS[k] }));

interface DateFieldProps {
  label: string;
  value: string | null;
  disabled?: boolean;
  onChange: (value: string | null) => void;
}

const DateField = ({ label, value, disabled, onChange }: DateFieldProps) => (
  <DatePicker
    aria-label={label}
    format="DD.MM.YYYY"
    value={value ? dayjs(value) : null}
    disabled={disabled}
    onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : null)}
    className="w-full"
  />
);

interface HaulierViewProps {
  customerId: string;
}

// One haulier: who it is, why it can or cannot be put on a trip, and its Trucking profile. Anyone
// fills in the profile; a manager blocks or unblocks and manages its portal users. Saves carry the version
// the draft was started from: typed over a newer profile, they are refused.
export const HaulierView = ({ customerId }: HaulierViewProps) => {
  const toast = useToast();
  const { user } = useAuth();
  const { haulier, isLoading, error, reload, save, isSaving, block, unblock, isBlocking, addCertificate, isAttaching, approve, isApproving, checkVat, isCheckingVat } = useHaulier(customerId);
  const { settings } = useTruckingSettings();
  const [held, setHeld] = useState<HeldDraft<ProfileDraft> | null>(null);
  const draft = held?.draft ?? null;
  const [conflict, setConflict] = useState(false);
  const [blockMode, setBlockMode] = useState<"block" | "fraud" | "unblock" | null>(null);

  // The haulier as read (set while rendering): a newer one replaces the draft only while nothing is edited here (followRecord).
  const [seen, setSeen] = useState<HaulierDetail | null>(null);
  if (haulier && haulier !== seen) {
    setSeen(haulier);
    setHeld(!held || !seen ? heldOf(haulier) : followRecord(held, heldOf(seen), heldOf(haulier)));
  }

  // A link to the VAT register card (from a blocked haulier invoice) lands there once the page is drawn.
  const loaded = !!haulier;
  useEffect(() => {
    if (loaded && window.location.hash === "#vat-register") document.getElementById("vat-register")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [loaded]);

  const dirty = !!draft && !!haulier && !same(draft, draftOf(haulier));
  useUnsavedGuard(dirty, "trucking-haulier");
  const problems = useMemo(() => (draft ? profileProblems(draft) : []), [draft]);

  // Active vehicle types, plus any the haulier still has that were switched off since.
  const vehicleOptions = useMemo(() => {
    const types = settings?.vehicleTypes ?? [];
    const chosen = new Set(draft?.vehicleTypes ?? []);
    const known = new Set(types.map((t) => t.code));
    return [
      ...types.filter((t) => t.active || chosen.has(t.code)).map((t) => ({ value: t.code, label: t.active ? t.label : `${t.label} (switched off)` })),
      ...[...chosen].filter((c) => !known.has(c)).map((c) => ({ value: c, label: c })),
    ];
  }, [settings, draft?.vehicleTypes]);

  if (isLoading) {
    return (
      <div className="flex justify-center p-20">
        <Spin size="large" />
      </div>
    );
  }
  if (!haulier || !draft) {
    return (
      <div className="p-10 text-center text-slate-500">
        {isNotFound(error) ? "This company is not a haulier. Give it the Haulier role in the Customer Database first." : `Could not load the haulier: ${sentence(apiErrorMessage(error))}`}{" "}
        <Link href="/trucking?tab=hauliers" className={LINK}>
          Back to Hauliers
        </Link>
      </div>
    );
  }

  const p = haulier.profile;
  const canBlock = isTruckingManager(user);
  const blockReason = managerOnlyReason(user, "block or unblock a haulier");
  // As the server has it: a block for fraud is lifted by another manager than who set it.
  const ownFraudBlock = p.blockKind === "FRAUD" && user?.role !== "superadmin" && p.blockedByUserId === user?.id ? "You blocked it for fraud: another manager lifts the block" : "";
  // The 30-day hold after a bank-account change (owner decision 6), while it runs.
  const bankHold = p.bankChangeHoldUntil && Date.parse(p.bankChangeHoldUntil) > Date.now() ? p.bankChangeHoldUntil : null;
  const set = <K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) => setHeld((h) => (h ? { ...h, draft: { ...h.draft, [key]: value } } : h));

  const handleSave = async () => {
    if (!held) return;
    try {
      const res = await save({ ...draft, preferredLanes: draft.preferredLanes.map(({ key: _key, ...lane }) => lane), version: held.version });
      setHeld(heldOf(res.haulier));
      setConflict(false);
      toast.success("Haulier saved");
    } catch (e) {
      if (isVersionConflict(e)) setConflict(true);
      else toast.error(`Could not save the haulier: ${apiErrorMessage(e)}`);
    }
  };
  // A draft whose fields nobody else changed survives the reload on the new version (followRecord); one whose
  // fields were changed elsewhere takes the newer record, or its save would be refused again.
  const handleReload = async () => {
    const before = heldOf(seen ?? haulier);
    const res = await reload();
    if (!res.data) return;
    const next = heldOf(res.data.haulier);
    setHeld((h) => {
      const followed = h ? followRecord(h, before, next) : next;
      return followed.version === next.version ? followed : next;
    });
    setConflict(false);
  };
  const handleBlockConfirm = async (reason: string, kind: BlockKind) => {
    const lifts = blockMode === "unblock";
    try {
      if (lifts) await unblock(reason);
      else await block({ reason, kind });
      toast.success(lifts ? "Haulier unblocked" : "Haulier blocked");
      setBlockMode(null);
    } catch (e) {
      toast.error(`Could not ${lifts ? "unblock" : "block"} the haulier: ${apiErrorMessage(e)}`);
    }
  };

  return (
    <div className="bg-slate-50 min-h-full">
      <div className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
<BackLink href="/trucking?tab=hauliers" className="mb-1">Hauliers</BackLink>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className={PAGE_TITLE}>{haulier.companyName}</h1>
              <HaulierStatusChip status={haulier.status} />
            </div>
            <div className={`${PAGE_SUBTITLE} mt-1`}>
              {TERMS.haulier} · IČO {haulier.ico || "—"}
              {haulier.dic ? ` · DIČ ${haulier.dic}` : ""}
              {haulier.city ? ` · ${haulier.city}` : ""}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/customers/${customerId}`} className={`${LINK} text-[13px] font-semibold`}>
              Open in Customer Database
            </Link>
            {p.blocked && p.blockKind !== "FRAUD" && canBlock && (
              <Button danger icon={<LockOutlined />} onClick={() => setBlockMode("fraud")}>
                Block for fraud…
              </Button>
            )}
            <Tooltip title={blockReason || ownFraudBlock || undefined}>
              {p.blocked ? (
                <Button icon={<UnlockOutlined />} disabled={!canBlock || !!ownFraudBlock} onClick={() => setBlockMode("unblock")}>
                  Unblock…
                </Button>
              ) : (
                <Button danger icon={<LockOutlined />} disabled={!canBlock} onClick={() => setBlockMode("block")}>
                  Block…
                </Button>
              )}
            </Tooltip>
          </div>
        </div>
        <div className="mt-3 max-w-[900px]">
          <HaulierIssueList issues={haulier.issues} />
          {p.blocked && (
            <p className={`mt-1 mb-0 ${HINT}`}>
              Blocked{p.blockKind ? ` (${p.blockKind.toLowerCase()}${p.blockKind === "FRAUD" ? ", its payments are held" : ""})` : ""}
              {p.blockedBy ? ` by ${p.blockedBy}` : ""}
              {p.blockedAt ? ` on ${businessDateTime(p.blockedAt)}` : ""}
              {p.blockReason ? `: “${p.blockReason}”` : ""}
            </p>
          )}
        </div>
      </div>

      <div className="max-w-[1100px] mx-auto p-4 sm:p-6 flex flex-col gap-4">
        {haulier.companyApproval && (
          <Alert type="warning" showIcon message={companyApprovalText(haulier.companyApproval)} description="Until then it is not in the Hauliers list; its profile can be prepared here." />
        )}
        {p.version === 0 && <Alert type="info" showIcon message="No Trucking profile yet — fill in insurance and licence, then save. Until then the haulier stays blocked." />}
        {conflict && (
          <Alert
            type="error"
            showIcon
            message={HAULIER_CONFLICT_TEXT}
            action={
              <Button size="small" onClick={handleReload}>
                Reload
              </Button>
            }
          />
        )}

        {p.version > 0 && (
          <HaulierApprovalCard
            haulier={haulier}
            manager={canBlock}
            dirty={dirty}
            addCertificate={addCertificate}
            approve={approve}
            busy={isAttaching || isApproving}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <SectionCard title={TERMS.liabilityInsurance}>
            <div className="grid grid-cols-2 gap-3">
              <TruckingField label="Insurer">
                <Input aria-label="Insurer" value={draft.insurer} onChange={(e) => set("insurer", e.target.value)} />
              </TruckingField>
              <TruckingField label="Policy no.">
                <Input aria-label="Insurance policy number" value={draft.insurancePolicyNo} onChange={(e) => set("insurancePolicyNo", e.target.value)} />
              </TruckingField>
              <TruckingField group label="Limit">
                <div className="flex gap-2">
                  <DecimalInput
                    aria-label="Insurance limit"
                    min={0}
                    step={100000}
                    value={draft.insuranceLimit}
                    onChange={(v) => set("insuranceLimit", v ?? null)}
                    className="flex-1"
                  />
                  <Select aria-label="Insurance currency" value={draft.insuranceCurrency} options={CURRENCY_OPTIONS} onChange={(v) => set("insuranceCurrency", v)} className="w-[84px]" />
                </div>
              </TruckingField>
              <TruckingField label="Valid to">
                <DateField label="Insurance valid to" value={draft.insuranceValidTo} onChange={(v) => set("insuranceValidTo", v)} />
              </TruckingField>
            </div>
          </SectionCard>

          <SectionCard title={TERMS.transportLicence}>
            <div className="grid grid-cols-2 gap-3">
              <TruckingField label="Licence no.">
                <Input aria-label="Licence number" value={draft.licenceNo} onChange={(e) => set("licenceNo", e.target.value)} />
              </TruckingField>
              <TruckingField label="Valid to">
                <DateField label="Licence valid to" value={draft.licenceUnlimited ? null : draft.licenceValidTo} disabled={draft.licenceUnlimited} onChange={(v) => set("licenceValidTo", v)} />
              </TruckingField>
              <div className="col-span-2 flex items-center gap-2">
                <Switch size="small" checked={draft.licenceUnlimited} aria-label="Licence has no end date" onChange={(on) => set("licenceUnlimited", on)} />
                <span className="text-[13px] text-slate-700">No end date</span>
                <span className={HINT}>— a Czech licence (koncese) is usually issued without one</span>
              </div>
            </div>
          </SectionCard>

          <div id="vat-register" className="scroll-mt-4">
            <SectionCard title="VAT register">
              <div className="flex flex-col gap-3">
                {/* Kept in the Customer Database (Council Outlay 7, step 6b): shown here, changed there by a manager, and copied here on every save. */}
                <Alert
                  type="info"
                  showIcon
                  icon={<LockOutlined />}
                  message={
                    <>
                      The VAT register details, bank accounts and payment terms are kept in the Customer Database.{" "}
                      <Link href={`/customers/${customerId}?tab=finance`} className={`${LINK} font-semibold`}>
                        Change them there
                      </Link>
                    </>
                  }
                />
                <div className="flex items-center gap-2">
                  <Switch size="small" checked={draft.vatUnreliable} disabled aria-label={TERMS.unreliableVatPayer} />
                  <span className={`text-[13px] ${draft.vatUnreliable ? "font-semibold text-red-700" : "text-slate-700"}`}>{TERMS.unreliableVatPayer}</span>
                  {draft.vatUnreliable && <span className="text-[12px] text-red-600">— blocks the haulier</span>}
                </div>
                <div className="flex items-center gap-2">
                  <Switch size="small" checked={draft.bankAccountPublished} disabled aria-label="Bank account published" />
                  <span className="text-[13px] text-slate-700">Bank account published in the VAT register</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-700">
                  <span>Last checked: {draft.vatCheckedAt ? formatDate(draft.vatCheckedAt) : "never"}</span>
                  {/* The Czech VAT register read now (Owl Council 3, D14 (b)): a manager. */}
                  {canBlock && (
                    <button
                      type="button"
                      className={`${btnDefault} ml-auto`}
                      disabled={isCheckingVat}
                      onClick={() =>
                        void checkVat()
                          // What the check really did (Test Council S7-09): "checked" only when something was written.
                          .then((res) => (res.check.checked ? toast.success(res.check.message) : toast.warning(res.check.message)))
                          .catch((e: unknown) => toast.error(`Could not check the VAT register: ${apiErrorMessage(e)}`))
                      }
                    >
                      {isCheckingVat ? "Checking…" : "Check the VAT register now"}
                    </button>
                  )}
                </div>
                <HaulierBankAccounts accounts={draft.bankAccounts ?? []} onChange={() => undefined} readOnly />
                {bankHold ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={`Bank accounts changed${p.bankAccountsChangedBy ? ` by ${p.bankAccountsChangedBy}` : ""} on ${businessDateTime(p.bankAccountsChangedAt!)}`}
                    description={`${confirmationNote(p.bankAccountsConfirmation, p.bankAccountsConfirmedBy)} Until ${businessDateTime(bankHold)} an invoice from this haulier is never approved automatically, even on an exact match: a manager approves it.`}
                  />
                ) : (
                  p.bankAccountsChangedAt && (
                    <p className={`m-0 ${HINT}`}>
                      Last account added{p.bankAccountsChangedBy ? ` by ${p.bankAccountsChangedBy}` : ""} on {businessDateTime(p.bankAccountsChangedAt)}.{" "}
                      {confirmationNote(p.bankAccountsConfirmation, p.bankAccountsConfirmedBy)}
                    </p>
                  )
                )}
                <p className={`m-0 ${HINT}`}>
                  The Czech VAT register is read automatically when an invoice is approved, before a payment is noted and once a day for every haulier we owe (by hand
                  when it is out of reach); a check older than 30 days shows a warning, and a payment is approved and paid only with a check made on or after the
                  invoice&apos;s DUZP and within the last 7 days. A haulier invoice is blocked while the haulier is an unreliable VAT payer, its account is not
                  published, or the invoice&apos;s account is not one listed here (any haulier&apos;s, also one abroad or without a VAT id); a Czech VAT payer is paid only into a Czech account. For 30 days after an account is
                  added - and always when the user who added it enters the invoice, or the invoice is above 50,000 CZK with VAT - an exact match waits for a manager&apos;s approval.
                </p>
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Capabilities and terms">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 flex items-center gap-2">
                <Switch size="small" checked={draft.adrCapable} aria-label="ADR capable" onChange={(on) => set("adrCapable", on)} />
                <span className="text-[13px] text-slate-700">{TERMS.adr} capable (dangerous goods)</span>
              </div>
              <div className="col-span-2">
                <TruckingField label={`${TERMS.vehicleType}s`}>
                  <Select
                    mode="multiple"
                    aria-label="Vehicle types"
                    value={draft.vehicleTypes}
                    options={vehicleOptions}
                    placeholder="Choose the vehicle types it sends"
                    onChange={(v: string[]) => set("vehicleTypes", v)}
                    className="w-full"
                  />
                </TruckingField>
              </div>
              <TruckingField label="Payment days" hint="Kept in the Customer Database">
                <InputNumber aria-label="Payment days" min={0} precision={0} value={draft.paymentDays} disabled className="w-full" />
              </TruckingField>
              <TruckingField label="Currency" hint="Kept in the Customer Database">
                <Select aria-label="Currency" value={draft.currency} options={CURRENCY_OPTIONS} disabled className="w-full" />
              </TruckingField>
              <div className="col-span-2">
                <TruckingField label={TERMS.costSplit} hint="How its price for a whole trip is shared across the consignments on it.">
                  <Select aria-label="Cost split basis" value={draft.costSplitBasis} options={COST_SPLIT_OPTIONS} onChange={(v) => set("costSplitBasis", v)} className="w-full" />
                </TruckingField>
              </div>
            </div>
          </SectionCard>
        </div>

        <SectionCard title={`${TERMS.preferredLane}s`}>
          <HaulierLanesTable lanes={draft.preferredLanes} onChange={(lanes) => set("preferredLanes", lanes)} />
        </SectionCard>

        <SectionCard title="Notes">
          <Input.TextArea aria-label="Notes" autoSize={{ minRows: 3, maxRows: 10 }} value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
        </SectionCard>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="primary" onClick={handleSave} loading={isSaving} disabled={!dirty || problems.length > 0}>
            Save changes
          </Button>
          <Button onClick={() => setHeld(heldOf(haulier))} disabled={!dirty || isSaving}>
            Discard
          </Button>
          {dirty && !problems.length && <span className="text-xs text-amber-700">unsaved changes</span>}
          {problems.length > 0 && <span className="text-xs text-red-600">{problems.join(" · ")}</span>}
        </div>

        <HaulierPortalUsers customerId={customerId} manageReason={managerOnlyReason(user, "add, reset or disable portal users")} />
      </div>

      <HaulierBlockDialog
        open={blockMode !== null}
        customerId={haulier.customerId}
        mode={blockMode ?? "block"}
        companyName={haulier.companyName}
        loading={isBlocking}
        onClose={() => setBlockMode(null)}
        onConfirm={handleBlockConfirm}
      />
    </div>
  );
};

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Form, Input, Spin, Switch, Select } from "antd";
import { PlusOutlined, DeleteOutlined, UploadOutlined, SearchOutlined } from "@ant-design/icons";
import { ErrCode, api, apiErrorMessage, isAPIError } from "@/lib/api";
import { CURRENCIES } from "@/lib/enums";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { isLeavingApp, savingScreens } from "@/lib/confirmLeave";
import { czechPhoneRule } from "@/lib/phone";
import { useInvoiceProfile, type InvoiceProfile, type InvoiceProfileInput } from "@/hooks/useInvoiceProfile";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { SearchSelect } from "@/components/SearchSelect";
import { COUNTRY_OPTIONS, COUNTRY_SEARCH } from "@/components/countryOptions";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { BTN, BTN_SM, CARD, HINT, LABEL_TEXT } from "@/styles/ui";
import { accountErrors, companyErrors, settledMarks } from "../_lib/accountErrors";
import { aresFill } from "../_lib/aresFill";
import { dueDaysProblem, parseDays } from "../_lib/dueDays";
import { PROFILE_FIELDS, changedBy, mergeProfile, profileChanged, type ProfileValues } from "../_lib/mergeProfile";
import { InvoiceProfileChanges } from "./InvoiceProfileChanges";

/** The database keeps the logo as a data URL; the server allows about 300 KB. */
const MAX_LOGO_BYTES = 290 * 1024;

/** The server takes no more bank accounts than this. */
const MAX_BANK_ACCOUNTS = 10;

const PROFILE_CHANGED = "Someone else changed the invoicing details meanwhile";

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The form's values as a profile: the due days are a text while they are typed. */
const asProfile = (values: InvoiceProfileInput, logoData: string): ProfileValues => ({
  ...values,
  defaultDueDays: parseDays(values.defaultDueDays) as number,
  bankAccounts: values.bankAccounts ?? [],
  logoData,
});

/** Section title inside the card. */
interface GroupProps {
  title: string;
  children: React.ReactNode;
}

const Group = ({ title, children }: GroupProps) => (
  <fieldset className="border-0 p-0 m-0 mb-4 min-w-0">
    <legend className={`${LABEL_TEXT} mb-2`}>{title}</legend>
    {children}
  </fieldset>
);

/**
 * Issuer details printed on every invoice: company name, address, IČO, DIČ, VAT payer,
 * bank accounts per currency and the logo. Issued invoices keep their own copy, so a
 * change here only affects invoices issued afterwards.
 */
export function InvoiceProfileManager() {
  const { profile, loadError, readAgain } = useInvoiceProfile();
  // The form starts from the loaded profile (initialValues), so it mounts only once it is here;
  // after a save it already holds what was saved.
  if (!profile && loadError) {
    return (
      <SectionCard title="Invoicing details">
        <LoadFailed what="the invoicing details" error={apiErrorMessage(loadError)} onRetry={() => void readAgain().catch(() => {})} />
      </SectionCard>
    );
  }
  if (!profile) {
    return (
      <div className={`${CARD} p-4 flex justify-center`}>
        <Spin />
      </div>
    );
  }
  return <InvoiceProfileForm profile={profile} />;
}

interface InvoiceProfileFormProps {
  profile: InvoiceProfile;
}

function InvoiceProfileForm({ profile }: InvoiceProfileFormProps) {
  const toast = useToast();
  const { user } = useAuth();
  const { saveProfile, readAgain, readChanges } = useInvoiceProfile();
  // The saved details the form was filled from: a save over someone else's change is refused by their version.
  const [base, setBase] = useState(profile);
  // What a save made meanwhile did to the form (see mergeProfile), and who made it.
  const [merged, setMerged] = useState<{ taken: string[]; both: string[]; by: { you: boolean; names: string } } | null>(null);
  const mergedRef = useRef<HTMLDivElement>(null);
  const [form] = Form.useForm<InvoiceProfileInput>();
  const [logo, setLogo] = useState(profile.logoData);
  const values = Form.useWatch((all: InvoiceProfileInput) => all, form);
  const icoValue = values?.ico ?? "";
  // Compared with what is saved, so a change taken back is no change.
  const dirty = !!values && profileChanged(base, asProfile(values, logo));
  // From the click until the answer is in the form. The ref stops a second click that comes before the button is drawn as busy.
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  // A save on its way is not stopped by going to another page of the app: nothing to ask about.
  useUnsavedGuard(dirty && !saving, "invoicing-details");
  // Closing or reloading the tab may stop it, and then nobody says so: the browser asks.
  const unsavedYet = dirty && saving;
  useEffect(() => {
    if (!unsavedYet) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (isLeavingApp()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [unsavedYet]);
  // The field a problem is at: the save button is far below most of them.
  const [toShow, setToShow] = useState<(string | number)[] | null>(null);
  const [looking, setLooking] = useState(false);
  // The IČO being looked up; an answer to an earlier one is dropped.
  const lookupRef = useRef<string | null>(null);
  // The company the form was last filled with from ARES; until then it is the saved one.
  const filledIco = useRef("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Puts `next` into the form, with `saved` as the details it was filled from. */
  const fill = useCallback(
    (next: ProfileValues, saved: InvoiceProfile) => {
      form.setFields(PROFILE_FIELDS.filter((name) => name !== "logoData").map((name) => ({ name, value: next[name], errors: [] })));
      setLogo(next.logoData);
      setBase(saved);
    },
    [form],
  );

  // Coming back to the page, the form starts from the details read earlier and newer ones arrive after it: they go
  // into a form nobody has touched. A touched one keeps what was typed, and its save is refused and merged.
  useEffect(() => {
    if (!dirty && !saving && profile.version > base.version) fill(profile, profile);
  }, [profile, base, dirty, saving, fill]);

  // Only once the save is over: the fields of a form being saved are disabled and take no focus.
  useEffect(() => {
    if (!toShow || saving) return;
    // To the middle, also a field already on screen: it may be there behind the page's sticky header.
    const field = document.getElementById(toShow.join("_"));
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [toShow, saving]);

  // The save button is at the bottom of the card and the warning at its top.
  useEffect(() => {
    if (!merged) return;
    mergedRef.current?.focus({ preventScroll: true });
    mergedRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [merged]);

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) return toast.error("The logo must be a PNG or JPEG image");
    if (file.size > MAX_LOGO_BYTES) return toast.error("The logo is too large (max. about 290 KB)");
    try {
      setLogo(await readAsDataUrl(file));
    } catch {
      toast.error("The logo file could not be read: choose it again");
    }
  };

  /** Fills the company from the Czech ARES registry, the same way the Customer Database does. */
  const lookUpAres = async () => {
    const ico = String(icoValue).replace(/\s/g, "");
    if (!/^\d{8}$/.test(ico)) {
      form.setFields([{ name: "ico", errors: ["IČO must be exactly 8 digits"] }]);
      return;
    }
    // Enter again for the same company
    if (lookupRef.current === ico) return;
    lookupRef.current = ico;
    setLooking(true);
    try {
      const a = await api.customers.aresLookup(ico);
      if (lookupRef.current !== ico) return;
      const { vatPayer, registerEntry } = form.getFieldsValue();
      const formIco = filledIco.current || base.ico;
      const filled = aresFill(a, { vatPayer, registerEntry: registerEntry ?? "", sameCompany: !formIco || formIco === a.ico });
      // field by field: setFieldsValue deep-merges the whole store, and antd warns about that here
      form.setFields((Object.keys(filled.values) as (keyof typeof filled.values)[]).map((name) => ({ name, value: filled.values[name], errors: [] })));
      filledIco.current = a.ico;
      if (filled.warn) toast.warning(filled.message);
      else toast.success(filled.message);
    } catch (e) {
      if (lookupRef.current === ico) form.setFields([{ name: "ico", errors: [`ARES lookup failed: ${apiErrorMessage(e)}`] }]);
    } finally {
      if (lookupRef.current === ico) {
        lookupRef.current = null;
        setLooking(false);
      }
    }
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setToShow(null);
    try {
      // a field that fails validation shows its own message; nothing to save then
      const checked = await form.validateFields().catch((e: { errorFields?: { name: (string | number)[] }[] }) => {
        const first = e.errorFields?.[0];
        if (first) setToShow(first.name);
        return null;
      });
      if (!checked) return;
      setSaving(true);
      // Signing out or working as another company may stop it too, from whichever page of the app: asked first.
      if (dirty) savingScreens.add("invoicing-details");
      await save(asProfile(checked, logo));
    } finally {
      savingScreens.delete("invoicing-details");
      savingRef.current = false;
      setSaving(false);
    }
  };

  const save = async (mine: ProfileValues) => {
    try {
      const { profile: saved } = await saveProfile({ ...mine, version: base.version });
      toast.success("Invoicing details saved");
      if (!mounted.current) return;
      // As saved, not as typed: an IBAN without its spaces.
      fill(saved, saved);
      filledIco.current = "";
      setMerged(null);
    } catch (e) {
      if (mounted.current && isAPIError(e) && e.code === ErrCode.Aborted) return takeOverTheirs(mine);
      // the server lists every problem, e.g. "IČO check digit does not match"
      toast.error(`The invoicing details were not saved: ${apiErrorMessage(e)}`);
      if (mounted.current) markRefused(apiErrorMessage(e));
    }
  };

  /** Marks the fields the server refused and goes to the first. */
  const markRefused = (message: string) => {
    const company = companyErrors(message);
    form.setFields(company.map((p) => ({ name: p.field, errors: [p.problem] })));
    const problems = accountErrors(message);
    const name = (p: (typeof problems)[number]) => ["bankAccounts", p.index, p.field] as ["bankAccounts", number, typeof p.field];
    form.setFields(
      problems.map((p) => ({ name: name(p), errors: problems.filter((o) => o.index === p.index && o.field === p.field).map((o) => o.problem) })),
    );
    if (company[0]) setToShow([company[0].field]);
    else if (problems[0]) setToShow(name(problems[0]));
  };

  // The server's mark goes once what it was about is changed: antd clears it only on a field with rules of its own.
  const handleValuesChange = (changed: Partial<InvoiceProfileInput>) => {
    if ("web" in changed) form.setFields([{ name: "web", errors: [] }]);
    // "A VAT payer needs a DIČ"
    if ("vatPayer" in changed) form.setFields([{ name: "dic", errors: [] }]);
    if (changed.bankAccounts) {
      const settled = settledMarks(changed.bankAccounts, form.getFieldValue("bankAccounts") ?? []);
      form.setFields(settled.map((m) => ({ name: ["bankAccounts", m.index, m.field] as ["bankAccounts", number, typeof m.field], errors: [] })));
    }
  };

  // Saved by someone else meanwhile: their changes come into the form beside what was typed here, to be checked and saved.
  const takeOverTheirs = async (mine: ProfileValues) => {
    try {
      const [theirs, changes] = await Promise.all([readAgain(), readChanges().catch(() => [])]);
      if (!mounted.current) return toast.error(`${PROFILE_CHANGED}: your changes to the invoicing details were not saved`);
      const r = mergeProfile(base, mine, theirs);
      fill(r.merged, theirs);
      // The very same details are saved already: by a save whose answer was lost, as a rule.
      if (!r.taken.length && !profileChanged(theirs, r.merged)) {
        setMerged(null);
        return toast.success("Invoicing details saved");
      }
      setMerged({ taken: r.taken, both: r.both, by: changedBy(changes, base.version, user?.email ?? "") });
    } catch (e) {
      toast.error(`${PROFILE_CHANGED}, and they could not be read: ${apiErrorMessage(e)}. Save again in a moment; what you typed stays here`);
    }
  };

  // Of the details the form shows: newer ones may be read while it holds unsaved changes.
  const missing = base.missingForIssue;
  const badAccounts = base.accountProblems ?? [];
  // The app's currencies; one an account was saved in before stays on offer.
  const currencies = [...new Set<string>([...CURRENCIES, ...base.bankAccounts.map((a) => a.currency)])];

  return (
    <SectionCard
      title="Invoicing details"
      wrapHeader
      // The fields stand beside each other by the width of the card, not of the window: the open menu takes a part of it.
      bodyClassName="p-4 @container"
      extra={
        missing.length === 0 && badAccounts.length > 0
          ? <Pill tone="amber" className="!whitespace-normal">Check the bank account: {badAccounts.map((a) => a.currency).join(", ")}</Pill>
          : missing.length === 0
          ? <Pill tone="green">Ready for invoicing</Pill>
          : <Pill tone="amber" className="!whitespace-normal">Missing: {missing.join(", ")}</Pill>
      }
    >
      <p className="text-[13px] text-slate-500 mt-0 mb-4">
        Printed on every invoice as the issuer. Issued invoices keep their own copy, so changes apply to new invoices only.
        The logo is printed on invoices, credit notes and statements, not on quotes and transport orders.
      </p>

      {merged && (
        <div ref={mergedRef} tabIndex={-1} className="mb-4 scroll-mt-24 outline-none">
          <Alert
            type="warning"
            showIcon
            message={
              merged.by.you
                ? "You saved the invoicing details meanwhile (in another window, or a save whose answer did not arrive), so this save was stopped"
                : `${merged.by.names} changed the invoicing details meanwhile, so your save was stopped`
            }
            description={
              <div className="break-words">
                {merged.taken.length > 0 && <div>Taken over into the form: {merged.taken.join(", ")}.</div>}
                {merged.both.length > 0 && <div>Changed here as well: {merged.both.join(", ")}. What you typed is shown; what is saved now is in the changes below.</div>}
                <div>{dirty ? "Check the form and save it again." : "Nothing is left to save."}</div>
              </div>
            }
          />
        </div>
      )}

      <Form form={form} layout="vertical" requiredMark={false} disabled={saving} initialValues={profile} onValuesChange={handleValuesChange}>
        <Group title="Company">
          <Form.Item label="IČO" required={false} className="mb-3" extra="Look up fills the company from the Czech ARES registry.">
            <div className="flex gap-2 max-w-md">
              {/* checked on saving: while it is typed, it is not 8 digits yet */}
              <Form.Item name="ico" noStyle validateTrigger={[]} rules={[{ pattern: /^\s*((\d\s*){8})?$/, message: "IČO must be exactly 8 digits" }]}>
                <Input
                  placeholder="8 digits"
                  maxLength={20}
                  inputMode="numeric"
                  onPressEnter={() => void lookUpAres()}
                  // a lookup error belongs to the IČO it was about: typing clears it
                  onChange={() => form.setFields([{ name: "ico", errors: [] }])}
                  aria-label="IČO"
                />
              </Form.Item>
              <Button icon={<SearchOutlined />} onClick={() => void lookUpAres()} loading={looking} disabled={saving || !String(icoValue).trim()}>
                Look up
              </Button>
            </div>
          </Form.Item>
          <Form.Item name="companyName" label="Company name" className="mb-3">
            <Input placeholder="e.g. Example Logistics s.r.o." maxLength={200} />
          </Form.Item>
          <div className="grid grid-cols-1 @sm:grid-cols-2 @2xl:grid-cols-[2fr_1fr_1fr_170px] gap-x-3">
            <Form.Item name="street" label="Street" className="mb-3 @sm:col-span-2 @2xl:col-span-1"><Input maxLength={200} /></Form.Item>
            <Form.Item name="city" label="City" className="mb-3"><Input maxLength={100} /></Form.Item>
            <Form.Item name="postalCode" label="Postal code" className="mb-3"><Input maxLength={20} /></Form.Item>
            <Form.Item name="country" label="Country" className="mb-3">
              <SearchSelect {...COUNTRY_SEARCH} options={COUNTRY_OPTIONS} popupMatchSelectWidth={false} />
            </Form.Item>
          </div>
          <div className="grid grid-cols-1 @sm:grid-cols-[1fr_auto] gap-x-3 items-end max-w-xl">
            <Form.Item
              name="dic"
              label="DIČ"
              className="mb-3"
              // checked again when VAT payer is switched
              dependencies={["vatPayer"]}
              rules={[({ getFieldValue }) => ({ required: !!getFieldValue("vatPayer"), message: "A VAT payer needs a DIČ" })]}
            >
              <Input placeholder="CZ12345678" maxLength={20} />
            </Form.Item>
            <Form.Item name="vatPayer" label="VAT payer (plátce DPH)" valuePropName="checked" className="mb-3">
              <Switch />
            </Form.Item>
          </div>
          {(base.warnings ?? []).length > 0 && (
            <Alert type="warning" showIcon className="mb-3" message={base.warnings!.map((x) => <div key={x}>{x}</div>)} />
          )}
          <Form.Item name="registerEntry" label="Commercial register entry" className="mb-3">
            <Input placeholder="e.g. C 12345 vedená u Městského soudu v Praze" maxLength={300} />
          </Form.Item>
        </Group>

        <Group title="Contact">
          <div className="grid grid-cols-1 @sm:grid-cols-2 @2xl:grid-cols-3 gap-x-3">
            <Form.Item
              name="email"
              label="E-mail"
              className="mb-3"
              // A space copied with the address is no mistake: the server takes it off.
              rules={[{ type: "email", transform: (v?: string) => (v ?? "").trim(), message: "Write an e-mail address, e.g. invoices@company.cz" }]}
            >
              <Input maxLength={200} inputMode="email" />
            </Form.Item>
            {/* A digit too many stays and is said: cut off, one typed into the middle would push the last one out. */}
            <Form.Item name="phone" label="Phone" className="mb-3" rules={[czechPhoneRule]}><Input maxLength={50} inputMode="tel" /></Form.Item>
            <Form.Item name="web" label="Web" className="mb-3"><Input maxLength={200} inputMode="url" /></Form.Item>
          </div>
        </Group>

        <Group title="Bank accounts">
          <p className="text-[13px] text-slate-500 mt-0 mb-2">
            One account per currency. An invoice shows the account in its own currency.
          </p>
          {badAccounts.length > 0 && (
            <Alert
              type="warning"
              showIcon
              className="mb-2"
              message={badAccounts.map((a) => (
                <div key={a.currency}>
                  {a.currency}: {a.problem}
                </div>
              ))}
            />
          )}
          <Form.List name="bankAccounts">
            {(fields, { add, remove }) => (
              <div className="flex flex-col gap-3">
                {fields.map(({ key, name }) => (
                  <div key={key} role="group" aria-label={`Bank account ${name + 1}`} className="border border-slate-200 rounded-lg px-3 pt-2 pb-3">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[13px] font-medium text-slate-700">Bank account {name + 1}</span>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove bank account ${name + 1}`} onClick={() => remove(name)} />
                    </div>
                    <div className="grid grid-cols-1 @sm:grid-cols-[1fr_1.4fr] @3xl:grid-cols-[84px_1fr_160px_1.6fr_120px] gap-2 items-start">
                      <Form.Item name={[name, "currency"]} label="Currency" className="mb-0" rules={[{ required: true, message: "Currency" }]}>
                        <Select options={currencies.map((c) => ({ value: c, label: c }))} />
                      </Form.Item>
                      <Form.Item name={[name, "bankName"]} label="Bank" className="mb-0"><Input maxLength={200} /></Form.Item>
                      <Form.Item name={[name, "accountNumber"]} label="Account number" className="mb-0"><Input placeholder="19-2000145399/0800" maxLength={50} /></Form.Item>
                      <Form.Item name={[name, "iban"]} label="IBAN" className="mb-0"><Input maxLength={50} /></Form.Item>
                      <Form.Item name={[name, "swift"]} label="SWIFT / BIC" className="mb-0"><Input maxLength={20} /></Form.Item>
                    </div>
                  </div>
                ))}
                <div>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={saving || fields.length >= MAX_BANK_ACCOUNTS}
                    onClick={() => add({ currency: "CZK", bankName: "", accountNumber: "", iban: "", swift: "" })}
                  >
                    Add bank account
                  </Button>
                  {fields.length >= MAX_BANK_ACCOUNTS && <span className={`${HINT} ml-2`}>At most {MAX_BANK_ACCOUNTS} accounts</span>}
                </div>
              </div>
            )}
          </Form.List>
        </Group>

        <Group title="Invoice">
          <div className="grid grid-cols-1 @sm:grid-cols-[180px_1fr] gap-x-3">
            <Form.Item
              name="defaultDueDays"
              label="Default due days"
              tooltip="Used when the customer has no payment terms"
              className="mb-3"
              rules={[
                {
                  validator: (_, v: unknown) => {
                    const problem = dueDaysProblem(v);
                    return problem ? Promise.reject(new Error(problem)) : Promise.resolve();
                  },
                },
              ]}
            >
              {/* A plain box: antd's number box puts the old number back over a text it can't read, without a word. */}
              <Input
                inputMode="numeric"
                maxLength={20}
                suffix="days"
                onBlur={(e) => {
                  if (!dueDaysProblem(e.target.value)) form.setFieldValue("defaultDueDays", parseDays(e.target.value));
                }}
              />
            </Form.Item>
            <Form.Item name="footerNote" label="Footer note" className="mb-3">
              <Input placeholder="Printed at the bottom of every invoice (optional)" maxLength={1000} />
            </Form.Item>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise
              <img src={logo} alt="Invoice logo" className="h-12 max-w-[180px] object-contain border border-slate-200 rounded-md p-1" />
            ) : (
              <span className={HINT}>No logo</span>
            )}
            <label className="relative inline-flex">
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="peer sr-only"
                disabled={saving}
                onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ""; }}
              />
              <span className={`${BTN} ${BTN_SM} peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-500 peer-focus-visible:ring-offset-1 ${saving ? "opacity-50" : ""}`}>
                <UploadOutlined /> {logo ? "Change logo" : "Upload logo"}
              </span>
            </label>
            {logo && <Button size="small" type="text" danger onClick={() => setLogo("")}>Remove logo</Button>}
          </div>
        </Group>

        <div className="flex justify-end">
          <Button type="primary" disabled={looking} loading={saving} onClick={handleSave}>Save invoicing details</Button>
        </div>
      </Form>
      <InvoiceProfileChanges />
    </SectionCard>
  );
}

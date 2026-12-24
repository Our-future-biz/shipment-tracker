"use client";

import { useState } from "react";
import { Alert, Button, Form, Input, InputNumber, Spin, Switch, Select } from "antd";
import { PlusOutlined, DeleteOutlined, UploadOutlined, SearchOutlined } from "@ant-design/icons";
import { ErrCode, api, apiErrorMessage, isAPIError } from "@/lib/api";
import { CURRENCIES } from "@/lib/enums";
import { useToast } from "@/lib/toast";
import { czechPhoneRule, limitCzechPhone } from "@/lib/phone";
import { useInvoiceProfile, type InvoiceProfile, type InvoiceProfileInput } from "@/hooks/useInvoiceProfile";
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard";
import { COUNTRY_OPTIONS } from "@/components/countryOptions";
import { LoadFailed } from "@/components/LoadFailed";
import { Pill } from "@/components/Pill";
import { SectionCard } from "@/components/SectionCard";
import { BTN, BTN_SM, CARD, HINT, LABEL_TEXT } from "@/styles/ui";
import { mergeProfile } from "../_lib/mergeProfile";
import { InvoiceProfileChanges } from "./InvoiceProfileChanges";

/** The database keeps the logo as a data URL; the server allows about 300 KB. */
const MAX_LOGO_BYTES = 290 * 1024;

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Section title inside the card. */
interface GroupProps {
  title: string;
  children: React.ReactNode;
}

const Group = ({ title, children }: GroupProps) => (
  <fieldset className="border-0 p-0 m-0 mb-4">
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
  const { saveProfile, isSaving, readAgain } = useInvoiceProfile();
  // The saved details the form was filled from: a save over someone else's change is refused by their version.
  const [base, setBase] = useState(profile);
  const [dirty, setDirty] = useState(false);
  // What a colleague's change did to the form (see mergeProfile).
  const [merged, setMerged] = useState<{ taken: string[]; both: string[] } | null>(null);
  useUnsavedGuard(dirty, "invoicing-details");
  const [form] = Form.useForm<InvoiceProfileInput>();
  const [logo, setLogo] = useState(profile.logoData);
  const vatPayer = Form.useWatch("vatPayer", form);
  const icoValue = Form.useWatch("ico", form) ?? "";
  const [looking, setLooking] = useState(false);

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) return toast.error("The logo must be a PNG or JPEG image");
    if (file.size > MAX_LOGO_BYTES) return toast.error("The logo is too large (max. about 290 KB)");
    try {
      setLogo(await readAsDataUrl(file));
      setDirty(true);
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
    setLooking(true);
    try {
      const a = await api.customers.aresLookup(ico);
      // field by field: setFieldsValue deep-merges the whole store, and antd warns about that here
      const filled: Partial<InvoiceProfileInput> = {
        ico: a.ico,
        companyName: a.companyName,
        street: a.street,
        city: a.postalCity,
        postalCode: a.postalCode,
        country: a.country || "CZ",
        dic: a.dic,
        vatPayer: a.vatPayer,
        // replaced too: an entry left over from another company would be wrong on the invoice
        registerEntry: a.registerEntry,
      };
      form.setFields(
        (Object.keys(filled) as (keyof InvoiceProfileInput)[]).map((name) => ({ name, value: filled[name], errors: [] })),
      );
      setDirty(true);
      toast.success(
        a.registerEntry
          ? `Filled from ARES: ${a.companyName} — check the details and save`
          : `Filled from ARES: ${a.companyName} — no commercial register entry in ARES, add it by hand if you have one`,
      );
    } catch (e) {
      form.setFields([{ name: "ico", errors: [`ARES lookup failed: ${apiErrorMessage(e)}`] }]);
    } finally {
      setLooking(false);
    }
  };

  const handleSave = async () => {
    // a field that fails validation shows its own message; nothing to save then
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const mine = { ...values, logoData: logo, bankAccounts: values.bankAccounts ?? [] };
    try {
      const { profile: saved } = await saveProfile({ ...mine, version: base.version });
      // As saved, not as typed (an IBAN without its spaces): a later comparison with someone else's change would take
      // the difference for a change made here.
      const values = Object.keys(mine).filter((name) => name !== "logoData") as (keyof InvoiceProfileInput)[];
      form.setFields(values.map((name) => ({ name, value: saved[name], errors: [] })));
      setBase(saved);
      setLogo(saved.logoData);
      setMerged(null);
      setDirty(false);
      toast.success("Invoicing details saved");
    } catch (e) {
      if (isAPIError(e) && e.code === ErrCode.Aborted) return takeOverTheirs(mine);
      // the server lists every problem, e.g. "IČO check digit does not match"
      toast.error(`The invoicing details were not saved: ${apiErrorMessage(e)}`);
    }
  };

  // Someone else saved meanwhile: their changes come into the form beside what was typed here, to be checked and saved.
  const takeOverTheirs = async (mine: Omit<InvoiceProfileInput, "version">) => {
    try {
      const theirs = await readAgain();
      const r = mergeProfile(base, mine, theirs);
      const { logoData, ...fields } = r.merged;
      form.setFields((Object.keys(fields) as (keyof typeof fields)[]).map((name) => ({ name, value: fields[name], errors: [] })));
      setLogo(logoData);
      setBase(theirs);
      setMerged({ taken: r.taken, both: r.both });
    } catch (e) {
      toast.error(`Someone else changed the invoicing details, and they could not be read: ${apiErrorMessage(e)}. Save again in a moment; what you typed stays here`);
    }
  };

  const missing = profile.missingForIssue;
  const badAccounts = profile.accountProblems ?? [];
  // The app's currencies; one an account was saved in before stays on offer.
  const currencies = [...new Set<string>([...CURRENCIES, ...profile.bankAccounts.map((a) => a.currency)])];

  return (
    <SectionCard
      title="Invoicing details"
      extra={
        missing.length === 0 && badAccounts.length > 0
          ? <Pill tone="amber">Check the bank account: {badAccounts.map((a) => a.currency).join(", ")}</Pill>
          : missing.length === 0
          ? <Pill tone="green">Ready for invoicing</Pill>
          : <Pill tone="amber">Missing: {missing.join(", ")}</Pill>
      }
    >
      <p className="text-[13px] text-slate-500 mt-0 mb-4">
        Printed on every invoice as the issuer. Issued invoices keep their own copy, so changes apply to new invoices only.
      </p>

      {merged && (
        <Alert
          type="warning"
          showIcon
          className="mb-4"
          message="Someone else changed the invoicing details meanwhile, so nothing was saved yet"
          description={
            <>
              {merged.taken.length > 0 && <div>Taken over from them: {merged.taken.join(", ")}.</div>}
              {merged.both.length > 0 && <div>Changed by both of you: {merged.both.join(", ")}. What you typed is shown; theirs is in the changes below.</div>}
              <div>Check the form and save it again.</div>
            </>
          }
        />
      )}

      <Form form={form} layout="vertical" requiredMark={false} disabled={isSaving} initialValues={profile} onValuesChange={() => setDirty(true)}>
        <Group title="Company">
          <Form.Item label="IČO" required={false} className="mb-3" extra="Look up fills the company from the Czech ARES registry.">
            <div className="flex gap-2 max-w-md">
              <Form.Item name="ico" noStyle>
                <Input
                  placeholder="8 digits"
                  inputMode="numeric"
                  onPressEnter={() => void lookUpAres()}
                  // a lookup error belongs to the IČO it was about: typing clears it
                  onChange={() => form.setFields([{ name: "ico", errors: [] }])}
                  aria-label="IČO"
                />
              </Form.Item>
              <Button icon={<SearchOutlined />} onClick={() => void lookUpAres()} loading={looking} disabled={isSaving || !String(icoValue).trim()}>
                Look up
              </Button>
            </div>
          </Form.Item>
          <Form.Item name="companyName" label="Company name" className="mb-3">
            <Input placeholder="e.g. Example Logistics s.r.o." maxLength={200} />
          </Form.Item>
          <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr_170px] gap-x-3">
            <Form.Item name="street" label="Street" className="mb-3"><Input maxLength={200} /></Form.Item>
            <Form.Item name="city" label="City" className="mb-3"><Input maxLength={100} /></Form.Item>
            <Form.Item name="postalCode" label="Postal code" className="mb-3"><Input maxLength={20} /></Form.Item>
            <Form.Item name="country" label="Country" className="mb-3">
              <Select showSearch options={COUNTRY_OPTIONS} optionFilterProp="search" popupMatchSelectWidth={false} />
            </Form.Item>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-x-3 items-end max-w-xl">
            <Form.Item
              name="dic"
              label="DIČ"
              className="mb-3"
              rules={[{ required: !!vatPayer, message: "A VAT payer needs a DIČ" }]}
            >
              <Input placeholder="CZ12345678" maxLength={20} />
            </Form.Item>
            <Form.Item name="vatPayer" label="VAT payer (plátce DPH)" valuePropName="checked" className="mb-3">
              <Switch />
            </Form.Item>
          </div>
          <Form.Item name="registerEntry" label="Commercial register entry" className="mb-3">
            <Input placeholder="e.g. C 12345 vedená u Městského soudu v Praze" maxLength={300} />
          </Form.Item>
        </Group>

        <Group title="Contact">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3">
            <Form.Item name="email" label="E-mail" className="mb-3" rules={[{ type: "email", message: "Write an e-mail address, e.g. invoices@company.cz" }]}>
              <Input maxLength={200} />
            </Form.Item>
            <Form.Item name="phone" label="Phone" className="mb-3" normalize={(v?: string) => limitCzechPhone(v ?? "")} rules={[czechPhoneRule]}><Input maxLength={50} /></Form.Item>
            <Form.Item name="web" label="Web" className="mb-3"><Input maxLength={200} /></Form.Item>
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
              <div className="flex flex-col gap-2">
                {fields.map(({ key, name }) => (
                  <div key={key} className="grid grid-cols-1 sm:grid-cols-[90px_1fr_1fr_1.4fr_1fr_32px] gap-2 items-start">
                    <Form.Item name={[name, "currency"]} className="mb-0" rules={[{ required: true, message: "Currency" }]}>
                      <Select aria-label="Account currency" options={currencies.map((c) => ({ value: c, label: c }))} />
                    </Form.Item>
                    <Form.Item name={[name, "bankName"]} className="mb-0"><Input placeholder="Bank" maxLength={200} aria-label="Bank name" /></Form.Item>
                    <Form.Item name={[name, "accountNumber"]} className="mb-0"><Input placeholder="19-2000145399/0800" maxLength={50} aria-label="Account number" /></Form.Item>
                    <Form.Item name={[name, "iban"]} className="mb-0"><Input placeholder="IBAN" maxLength={50} aria-label="IBAN" /></Form.Item>
                    <Form.Item name={[name, "swift"]} className="mb-0"><Input placeholder="SWIFT / BIC" maxLength={20} aria-label="SWIFT / BIC" /></Form.Item>
                    <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove bank account" onClick={() => remove(name)} />
                  </div>
                ))}
                <div>
                  <Button
                    size="small"
                    icon={<PlusOutlined />}
                    onClick={() => add({ currency: "CZK", bankName: "", accountNumber: "", iban: "", swift: "" })}
                  >
                    Add bank account
                  </Button>
                </div>
              </div>
            )}
          </Form.List>
        </Group>

        <Group title="Invoice">
          <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-x-3">
            <Form.Item
              name="defaultDueDays"
              label="Default due days"
              tooltip="Used when the customer has no payment terms"
              className="mb-3"
              rules={[
                { required: true, message: "Enter the number of days" },
                {
                  validator: (_, v: unknown) =>
                    v === null || v === undefined || v === "" || (Number.isInteger(v) && Number(v) >= 0 && Number(v) <= 365)
                      ? Promise.resolve()
                      : Promise.reject(new Error("Whole days, 0 to 365")),
                },
              ]}
            >
              {/* A decimal comma is read as one, so "1,5" is refused and never becomes 15. Given back as text: an emptied box is no number, not 0. */}
              <InputNumber parser={(v) => (v ?? "").replace(/\s/g, "").replace(",", ".") as unknown as number} className="!w-full" suffix="days" />
            </Form.Item>
            <Form.Item name="footerNote" label="Footer note" className="mb-3">
              <Input placeholder="Printed at the bottom of every invoice (optional)" maxLength={1000} />
            </Form.Item>
          </div>
          <div className="flex items-center gap-3">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing for next/image to optimise
              <img src={logo} alt="Invoice logo" className="h-12 max-w-[180px] object-contain border border-slate-200 rounded-md p-1" />
            ) : (
              <span className={HINT}>No logo</span>
            )}
            <label className="inline-flex">
              <input
                type="file"
                accept="image/png,image/jpeg"
                className="sr-only"
                disabled={isSaving}
                onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ""; }}
              />
              <span className={`${BTN} ${BTN_SM} ${isSaving ? "opacity-50" : ""}`}>
                <UploadOutlined /> {logo ? "Change logo" : "Upload logo"}
              </span>
            </label>
            {logo && <Button size="small" type="text" danger onClick={() => {
              setLogo("");
              setDirty(true);
            }}>Remove logo</Button>}
          </div>
        </Group>

        <div className="flex justify-end">
          <Button type="primary" disabled={looking} loading={isSaving} onClick={handleSave}>Save invoicing details</Button>
        </div>
      </Form>
      <InvoiceProfileChanges />
    </SectionCard>
  );
}

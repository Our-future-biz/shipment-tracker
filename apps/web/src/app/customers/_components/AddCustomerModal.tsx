"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AutoComplete, Button, Checkbox, Form, Input, Modal, Select } from "antd";
import type { InputRef, RefSelectProps } from "antd";
import { CheckCircleFilled, InfoCircleOutlined, SearchOutlined } from "@ant-design/icons";
import { useDebounced } from "@/hooks/useDebounced";
import { api, apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { SearchSelect } from "@/components/SearchSelect";
import { COUNTRY_OPTIONS, COUNTRY_SEARCH } from "@/components/countryOptions";
import { useToast } from "@/lib/toast";
import { ContactPhoneInput, phoneRules } from "../[id]/_components/ContactPhoneInput";
import { CustomerInfoRow } from "../[id]/_components/CustomerInfoRow";
import { CONTACT_ROLES, customerRoleOptions } from "../_lib/constants";
import { companyNameTooLong } from "../_lib/companyName";
import { ICO_LENGTH, lookupFieldOf, lookupStepOf, MIN_NAME_LENGTH, nameSearchHelpOf } from "../_lib/companyLookup";
import { useCanManageCustomers } from "@/lib/auth/AuthContext";
import { NewCustomerSalesOwner } from "./NewCustomerSalesOwner";
import { LABEL_TEXT, MODAL_TITLE } from "@/styles/ui";

const SEARCH_DELAY_MS = 400;
const ICO_INPUT_ID = "add-customer-ico";
// Czech companies are read from ARES; any other country is typed in by hand.
const REGISTRY_COUNTRY = "CZ";

type ManualCustomerValues = Omit<controllers.CustomerCreateManualRequest, "country" | "contact">;
type ContactValues = interfaces.CustomerContactRequest;

const ROLE_OPTIONS = CONTACT_ROLES.map((role) => ({ value: role, label: role }));
const NEW_CONTACT: ContactValues = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  role: "Logistics Manager",
};

interface AddCustomerModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (customerId: string, customer: interfaces.CustomerItem) => void;
  // Passed in by the list page, so the dialog does not start a customers query of its own.
  createCustomer: (
    params: controllers.CustomerCreateRequest,
  ) => Promise<controllers.CustomerCreateResponse>;
  createManualCustomer: (
    params: controllers.CustomerCreateManualRequest,
  ) => Promise<controllers.CustomerCreateManualResponse>;
  isCreating: boolean;
  /** Roles ticked when the dialog opens (Trucking adds hauliers). */
  defaultRoles?: interfaces.CustomerRole[];
  /**
   * A supplier added from a quote's Pricing: the name typed there to look up, and the quote. Every user
   * picks its supplier roles; unless a manager adds it, it waits for a manager's approval.
   */
  newSupplier?: { name: string; quoteNumber: string };
}

const CUSTOMER_ONLY: interfaces.CustomerRole[] = ["customer"];
const NO_ROLES: interfaces.CustomerRole[] = [];

// The API says what went wrong ("A customer with this IČO already exists", "ARES registry
// unavailable"). The fixed text covers failures without such a message: no connection, or a
// reply that did not come from the API (the client then reports the code "unknown").
function errorMessage(err: unknown, fallback: string): string {
  return isAPIError(err) && err.code !== ErrCode.Unknown && err.message ? apiErrorMessage(err) : fallback;
}

const required = (message: string) => [{ required: true, whitespace: true, message }];

const refuseTooLongName = (_: unknown, value?: string) => {
  const refusal = companyNameTooLong(value ?? "");
  return refusal ? Promise.reject(new Error(refusal)) : Promise.resolve();
};

export function AddCustomerModal({
  open,
  onClose,
  onCreated,
  createCustomer,
  createManualCustomer,
  isCreating,
  defaultRoles: givenRoles = CUSTOMER_ONLY,
  newSupplier,
}: AddCustomerModalProps) {
  const isManager = useCanManageCustomers();
  // A supplier role is a manager's decision; the server refuses anyone else - but for a supplier added
  // from a quote, which then waits for a manager's approval.
  const canGiveRoles = isManager || !!newSupplier;
  const defaultRoles = newSupplier ? NO_ROLES : givenRoles;
  const roleOptions = customerRoleOptions().filter((o) => !newSupplier || o.value !== "customer");
  const toast = useToast();
  const submitting = useRef(false);
  const [manualForm] = Form.useForm<ManualCustomerValues>();
  const [contactForm] = Form.useForm<ContactValues>();
  const [country, setCountry] = useState(REGISTRY_COUNTRY);
  // A company is a customer ("Direct Account"), a supplier (a haulier we subcontract trucking to, a rail operator, a
  // first / last mile haulier, a shipping line, a co-loader, an agent, a handling agent), or several of these.
  const [roles, setRoles] = useState<interfaces.CustomerRole[]>(defaultRoles);
  // The Sales owner picked (a user's id, null for nobody); undefined while untouched, when the server
  // gives the creator by the same rule the field starts with (mock council R12).
  const [ownerPick, setOwnerPick] = useState<string | null | undefined>(undefined);
  // A customer has a sales owner; a supplier added from a quote has none.
  const asksOwner = !newSupplier && roles.includes("customer");
  // What is typed: an IČO (digits only) or part of the company name.
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<interfaces.AresResult | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState("");
  // The matches drop down under the box; Look up opens them again after the click took the cursor away.
  const [matchesOpen, setMatchesOpen] = useState(false);
  const [nameAsked, setNameAsked] = useState(false);
  const queryInputRef = useRef<RefSelectProps>(null);
  const companyNameRef = useRef<InputRef>(null);
  // Number of the latest lookup. A response that carries an older number is dropped, so a
  // slow earlier request can never replace the result of a newer one.
  const lookupSeq = useRef(0);

  // A supplier typed on a quote is looked up by what was typed (in ARES, or as the name of a foreign one).
  const prefill = open ? newSupplier?.name.trim() ?? "" : "";
  useEffect(() => {
    if (!prefill) return;
    setQuery(/^\d+$/.test(prefill) ? prefill.slice(0, ICO_LENGTH) : prefill);
  }, [prefill]);

  const fromRegistry = country === REGISTRY_COUNTRY;
  // Which forms have been on screen: only those hold anything, and resetting one never shown warns.
  const shownManual = useRef(false);
  const shownContact = useRef(false);
  useEffect(() => {
    if (!fromRegistry) shownManual.current = true;
    if (!fromRegistry || preview) shownContact.current = true;
  }, [fromRegistry, preview]);
  const isIco = /^\d+$/.test(query);
  const searchName = useDebounced(isIco ? "" : query.trim(), SEARCH_DELAY_MS);
  const nameSearch = useQuery({
    queryKey: ["ares-search", searchName],
    queryFn: () => api.customers.aresSearch({ name: searchName }),
    enabled: fromRegistry && !preview && searchName.length >= MIN_NAME_LENGTH,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  const resetLookup = () => {
    lookupSeq.current += 1;
    setPreview(null);
    setError("");
    setLooking(false);
    setNameAsked(false);
  };

  const handleCountryChange = (next: string) => {
    setCountry(next);
    resetLookup();
  };

  const handleQueryChange = (text: string) => {
    // An IČO is kept to its 8 digits; a name is kept as typed.
    const next = /^[\d\s]+$/.test(text) ? text.replace(/\D/g, "").slice(0, ICO_LENGTH) : text;
    if (next === query) return;
    setQuery(next);
    // The preview is what gets created, so it must never describe another company than the field.
    resetLookup();
  };

  const lookup = async (ico: string) => {
    lookupSeq.current += 1;
    const seq = lookupSeq.current;
    setError("");
    setLooking(true);
    try {
      const result = await api.customers.aresLookup(ico);
      if (seq !== lookupSeq.current) return;
      setPreview(result);
    } catch (err) {
      if (seq !== lookupSeq.current) return;
      setPreview(null);
      setError(errorMessage(err, "Could not look the company up. Please try again."));
    } finally {
      if (seq === lookupSeq.current) setLooking(false);
    }
  };

  // Enter or the button: an IČO is looked up; a name puts the cursor back in the box and shows its
  // matches, or says it is still searching or found none (User Council E3 / T11).
  const handleLookup = () => {
    const step = lookupStepOf(query);
    if (step.kind === "refuse") setError(step.message);
    else if (step.kind === "ico") void lookup(query);
    else {
      setNameAsked(true);
      queryInputRef.current?.focus();
      setMatchesOpen(true);
    }
  };

  // A company picked from the suggestions is read by its IČO, which then stands in the field.
  const handleSelectCompany = (ico: string) => {
    setQuery(ico);
    void lookup(ico);
  };

  // Back to the IČO field, to look up another company.
  const handleChangeCompany = () => {
    resetLookup();
    queryInputRef.current?.focus();
  };

  const created = (customer: interfaces.CustomerItem) => {
    toast.success(
      customer.approvalStatus === "pending"
        ? `${customer.companyName} added - waiting for a manager's approval`
        : `${customer.companyName} added`,
    );
    onCreated(customer.id, customer);
  };

  // The contact person as sent: trimmed, and without what was left empty.
  const contactOf = (values: ContactValues): ContactValues => ({
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    email: values.email?.trim() || undefined,
    phone: values.phone || undefined,
    role: values.role,
  });

  // Both forms are checked at once, so every missing field shows; nothing is sent until all pass.
  // A double click must not create the customer twice: `isCreating` only turns true once the
  // request is out, after the forms were checked, so the click is held off here from the start.
  const handleCreate = async () => {
    if (submitting.current || isCreating || (fromRegistry && !preview) || roles.length === 0) return;
    submitting.current = true;
    try {
      await create();
    } finally {
      submitting.current = false;
    }
  };

  const create = async () => {
    let contact: ContactValues;
    let company: ManualCustomerValues | null = null;
    try {
      const [contactValues, manualValues] = await Promise.all([
        contactForm.validateFields(),
        fromRegistry ? Promise.resolve(null) : manualForm.validateFields(),
      ]);
      contact = contactOf(contactValues);
      company = manualValues;
    } catch {
      return;
    }
    try {
      let res: { customer: interfaces.CustomerItem };
      const fromQuote = newSupplier?.quoteNumber;
      const salesOwnerUserId = asksOwner ? ownerPick : undefined;
      if (fromRegistry && preview) res = await createCustomer({ ico: preview.ico, contact, roles, fromQuote, salesOwnerUserId });
      else if (company) res = await createManualCustomer({ ...company, country, contact, roles, fromQuote, salesOwnerUserId });
      else return;
      created(res.customer);
    } catch (err) {
      toast.error(errorMessage(err, "Could not create the customer"));
    }
  };

  const handleCancel = () => {
    // Closing now would hide the dialog and then still open the new customer once it is created.
    if (isCreating) return;
    onClose();
  };

  // The dialog takes the focus to its frame when it opens, after `autoFocus` has run, so typing
  // straight away was lost: the first field is focused again once the dialog is open (CDB#5).
  const handleAfterOpenChange = (isOpen: boolean) => {
    if (!isOpen) return;
    if (fromRegistry) queryInputRef.current?.focus();
    else companyNameRef.current?.focus();
  };

  const handleAfterClose = () => {
    // The two forms live outside the dialog, so what was typed would still be there next time (CDB-0218).
    if (shownManual.current) manualForm.resetFields();
    if (shownContact.current) contactForm.resetFields();
    setCountry(REGISTRY_COUNTRY);
    setRoles(defaultRoles);
    setOwnerPick(undefined);
    setQuery("");
    resetLookup();
  };

  // The suggestions are for the name as it stands, not for one typed before.
  const nameResults = !isIco && searchName === query.trim() ? nameSearch.data : undefined;
  const nameOptions = (nameResults?.companies ?? []).map((company) => ({
    value: company.ico,
    label: (
      <div className="py-0.5">
        <div className="font-medium text-slate-900 truncate">{company.companyName}</div>
        <div className="text-xs text-slate-500 truncate">
          IČO {company.ico}
          {company.address && ` · ${company.address}`}
        </div>
      </div>
    ),
  }));
  let nameSearchError = "";
  if (nameSearch.isError && !isIco) {
    const err = nameSearch.error;
    // The server limits searches per company and refuses names ARES can't take.
    if (isAPIError(err) && err.code === ErrCode.ResourceExhausted)
      nameSearchError = "Too many ARES searches just now — wait a minute and try again.";
    else if (isAPIError(err) && err.code === ErrCode.InvalidArgument)
      nameSearchError = errorMessage(err, "ARES can't search for this name. Try other words or the IČO.");
    else nameSearchError = errorMessage(err, "Could not search ARES. Please try again.");
  }
  const nameSearchHelp = isIco
    ? undefined
    : nameSearchHelpOf({ asked: nameAsked, name: query.trim(), searchedName: searchName, fetching: nameSearch.isFetching, results: nameResults });

  return (
    <Modal
      open={open}
      onCancel={handleCancel}
      afterOpenChange={handleAfterOpenChange}
      afterClose={handleAfterClose}
      title={<span className={MODAL_TITLE}>{newSupplier ? "Add supplier" : "Add Customer / Supplier"}</span>}
      width={560}
      destroyOnHidden
      footer={
        <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
          <Button onClick={handleCancel} disabled={isCreating}>
            Cancel
          </Button>
          <Button
            type="primary"
            onClick={() => void handleCreate()}
            loading={isCreating}
            disabled={(fromRegistry && !preview) || roles.length === 0}
          >
            {newSupplier ? "Create supplier" : "Create customer / Supplier"}
          </Button>
        </div>
      }
    >
      <Form layout="vertical" className="pt-3" requiredMark={false}>
        <Form.Item
          label={<RequiredLabel>Country</RequiredLabel>}
          htmlFor="add-customer-country"
          className="!mb-3"
        >
          <SearchSelect
            id="add-customer-country"
            {...COUNTRY_SEARCH}
            value={country}
            options={COUNTRY_OPTIONS}
            disabled={isCreating}
            onChange={handleCountryChange}
          />
        </Form.Item>
        {canGiveRoles && (
          <Form.Item
            label="Roles"
            extra={`A haulier is a company we subcontract trucking to. A rail operator, a first / last mile haulier (container trucking to and from ports and terminals) and a shipping line are suppliers whose tariffs are kept under Tariffs. A co-loader is a consolidator we hand LCL (groupage) cargo to. An agent is a forwarder abroad we work with. A handling agent can be chosen as the handling agent of a Co-Loading service. A company can have several roles.`}
            validateStatus={roles.length === 0 ? "error" : undefined}
            help={roles.length === 0 ? "Choose at least one role" : undefined}
            className="!mb-3"
          >
            <Checkbox.Group options={roleOptions} value={roles} onChange={setRoles} disabled={isCreating} />
          </Form.Item>
        )}
        {asksOwner && <NewCustomerSalesOwner picked={ownerPick} onPick={setOwnerPick} disabled={isCreating} />}
      </Form>

      {newSupplier && (
        <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900">
          {newSupplier.name.trim() ? <><b>{newSupplier.name.trim()}</b> is not in the Customer Database. </> : null}
          Fill in the company&apos;s details to add it as a supplier.
          {!isManager && " A manager approves it on Sales → Managers → Company approval; until then the quote can't be sent."}
        </div>
      )}

      <div className="flex items-center gap-2 rounded-lg bg-indigo-50 px-3 py-2.5 mb-4 text-[13px] text-slate-700">
        <InfoCircleOutlined aria-hidden className="text-indigo-500" />
        {fromRegistry
          ? "Company data will be retrieved from the Czech ARES registry."
          : "Please fill in the company details manually."}
      </div>

      {fromRegistry ? (
        <>
          <Form layout="vertical" requiredMark={false}>
            <Form.Item
              label={<RequiredLabel>Company name or IČO</RequiredLabel>}
              htmlFor={ICO_INPUT_ID}
              {...lookupFieldOf({ lookup: error, nameSearch: nameSearchError }, nameSearchHelp)}
            >
              <div className="flex gap-2">
                <AutoComplete
                  ref={queryInputRef}
                  id={ICO_INPUT_ID}
                  className="flex-1 min-w-0"
                  placeholder="e.g. Alza.cz or 27082440"
                  autoFocus
                  value={query}
                  options={nameOptions}
                  onChange={handleQueryChange}
                  onSelect={handleSelectCompany}
                  disabled={isCreating}
                  popupMatchSelectWidth
                  open={matchesOpen}
                  onOpenChange={setMatchesOpen}
                  notFoundContent={nameSearch.isFetching ? "Searching ARES…" : undefined}
                  // Enter on a highlighted suggestion picks it (onSelect); otherwise it looks the IČO up.
                  onInputKeyDown={(e) => {
                    if (e.key === "Enter" && isIco) handleLookup();
                  }}
                />
                <Button
                  type="primary"
                  icon={<SearchOutlined />}
                  onClick={handleLookup}
                  loading={looking || nameSearch.isFetching}
                  disabled={!query.trim() || isCreating}
                >
                  Look up
                </Button>
              </div>
            </Form.Item>
          </Form>

          {preview && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 mb-2">
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="inline-flex items-center gap-2 text-[13px] font-medium text-emerald-700">
                  <CheckCircleFilled aria-hidden className="text-emerald-600" />
                  Company found in ARES
                </span>
                <Button size="small" onClick={handleChangeCompany} disabled={isCreating}>
                  Change
                </Button>
              </div>
              <div className="text-[14px] font-semibold text-slate-900 mb-1">
                {preview.companyName || "—"}
              </div>
              <CustomerInfoRow label="IČO">
                <span className="tabular-nums">{preview.ico}</span>
              </CustomerInfoRow>
              <CustomerInfoRow label="DIČ (VAT ID)">{preview.dic}</CustomerInfoRow>
              <CustomerInfoRow label="Address">{preview.street}</CustomerInfoRow>
              <CustomerInfoRow label="City">{preview.postalCity || preview.city}</CustomerInfoRow>
              <CustomerInfoRow label="ZIP">{preview.postalCode}</CustomerInfoRow>
            </div>
          )}
        </>
      ) : (
        <Form form={manualForm} layout="vertical" requiredMark={false} disabled={isCreating} initialValues={prefill ? { companyName: prefill } : undefined}>
          <Form.Item
            name="companyName"
            label={<RequiredLabel>Company name</RequiredLabel>}
            rules={[...required("Company name is required"), { validator: refuseTooLongName }]}
          >
            <Input ref={companyNameRef} autoFocus />
          </Form.Item>
          <Form.Item
            name="street"
            label={<RequiredLabel>Street address</RequiredLabel>}
            rules={required("Street address is required")}
          >
            <Input />
          </Form.Item>
          <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr] gap-x-4">
            <Form.Item
              name="city"
              label={<RequiredLabel>City</RequiredLabel>}
              rules={required("City is required")}
            >
              <Input />
            </Form.Item>
            <Form.Item
              name="postalCode"
              label={<RequiredLabel>ZIP / Postal code</RequiredLabel>}
              rules={required("ZIP / Postal code is required")}
            >
              <Input />
            </Form.Item>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <Form.Item name="registrationNumber" label="Registration number">
              <Input placeholder="e.g. HRB 12345" />
            </Form.Item>
            {/* Not required: a customer can be set up before its VAT ID is known. */}
            <Form.Item name="vatId" label="VAT ID">
              <Input placeholder="e.g. DE123456789" />
            </Form.Item>
          </div>
        </Form>
      )}

      {/* Every customer starts with somebody to talk to: the person becomes its main contact. A Czech company
          shows the section once it is found in ARES, so the person is entered for the right company. */}
      {(!fromRegistry || preview) && (
        <div className="border-t border-slate-200 pt-4 mt-2">
          <div className={`${LABEL_TEXT} mb-3`}>Contact person</div>
          <Form
            form={contactForm}
            layout="vertical"
            requiredMark={false}
            initialValues={NEW_CONTACT}
            disabled={isCreating}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
              <Form.Item
                name="firstName"
                label={<RequiredLabel>First name</RequiredLabel>}
                rules={required("First name is required")}
              >
                <Input placeholder="Enter first name" />
              </Form.Item>
              <Form.Item
                name="lastName"
                label={<RequiredLabel>Last name</RequiredLabel>}
                rules={required("Last name is required")}
              >
                <Input placeholder="Enter last name" />
              </Form.Item>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
              <Form.Item
                name="email"
                label="Email"
                dependencies={["phone"]}
                // Spaces around a pasted address are dropped before the check, not refused by it (CDB#6).
                normalize={(value?: string) => value?.trim()}
                rules={[
                  { type: "email", message: "Enter a valid email address" },
                  ({ getFieldValue }) => ({
                    validator: (_, value?: string) =>
                      value?.trim() || getFieldValue("phone")
                        ? Promise.resolve()
                        : Promise.reject(new Error("Enter an email or a phone number")),
                  }),
                ]}
              >
                <Input placeholder="name@company.com" />
              </Form.Item>
              <Form.Item name="role" label="Role">
                <Select options={ROLE_OPTIONS} />
              </Form.Item>
            </div>
            <Form.Item
              name="phone"
              label="Phone"
              rules={phoneRules()}
            >
              <ContactPhoneInput defaultCountry={country} />
            </Form.Item>
          </Form>
        </div>
      )}
    </Modal>
  );
}

// A label with the red asterisk after it, as in the other dialogs of the section.
function RequiredLabel({ children }: { children: string }) {
  return (
    <>
      {children}
      <span className="ml-1 text-red-500">*</span>
    </>
  );
}

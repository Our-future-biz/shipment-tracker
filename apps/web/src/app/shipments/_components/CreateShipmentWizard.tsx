"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Button, Checkbox, Segmented } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { AppModal } from "@/components/AppModal";
import { Badge } from "@/components/Badge";
import { BTN_GHOST, BTN_SM, EMPTY, HINT, LABEL_TEXT, REF } from "@/styles/ui";
import { useToast } from "@/lib/toast";
import { useAuth } from "@/lib/auth/AuthContext";
import { api, apiErrorMessage, ErrCode, isAPIError } from "@/lib/api";
import { COLUMN_MAP } from "@/lib/columnConfig";
import { loadTypeLabel } from "@/lib/enums";
import { swallowSecondClick } from "@/lib/swallowSecondClick";
import { useCurrentExchangeRates } from "@/hooks/useExchangeRates";
import { useReadSalesQuote } from "@/hooks/useSalesQuote";
import { invalidateQuoteLists } from "@/hooks/useSalesQuotes";
import { getFieldValue, type ShipmentItem } from "@/hooks/useShipments";
import { quoteProblem } from "@/app/sales/_lib/quoteProblem";
import { toSalesQuote, type SalesQuote } from "@/app/sales/_lib/salesQuote";
import { ExchangeRatesError } from "@/app/sales/_components/ExchangeRatesError";
import { QuotePicker } from "@/app/sales/_components/QuotePicker";
import { QuoteStatusPill } from "@/app/sales/_components/QuoteStatusPill";
import { ShipmentPicker } from "@/app/sales/quote/[ref]/_components/CopyFromModal";
import { SHIPMENT_SOURCE_STATUSES, shipmentFromQuoteBlockedText } from "@/app/sales/_lib/shipmentLink";
import { quoteToCreateRequest, quotePreview, unNumberLeftOut } from "./quoteToShipment";
import { copiedLinks, withoutUnknownParty } from "@/app/shipments/_lib/parties";
import { CreditWarning } from "@/components/finance/CreditWarning";
import type { controllers, interfaces } from "@/lib/api/client";

interface CreateShipmentWizardProps {
  open: boolean;
  /**
   * The wizard is done. With `openShipmentId` it closes in order to show that shipment - the one
   * it created, or the one its quote already has; going there is the caller's, which may have a
   * navigation of its own to make and can make only one.
   */
  onClose: (openShipmentId?: string) => void;
  createShipment: (params: controllers.ShipmentCreateRequest) => Promise<controllers.ShipmentCreateResponse>;
  isCreating: boolean;
  /** The reference of the sales quote the wizard is opened for ("Create shipment" on the quote page). */
  fromQuote?: string | null;
  /** Opened to book another shipment under that quote: "Create another shipment" starts ticked. */
  anotherFromQuote?: boolean;
}

// "created": a shipment was made from a quote, but a step after it did not work - the wizard
// stays to say which, instead of opening the shipment as if all was done.
export type WizardStep = "ask-copy" | "select-fields" | "confirm-costs" | "created";

// Ordered field keys offered on the "Select Fields to Copy" step. No people: the copy's Person In
// Charge is whoever creates it, never the source's (which may still be an old free-text name).
// "origin" is not part of the create payload — it is applied via a follow-up update.
// The customer and what the job is (direction, mode, load type, service type) come along too (User
// Council O9/M1, owner's answer Q5): sent with the create, so the server gives the copy the status of
// its direction and the job number of its mode and load type at once.
export const COPYABLE_FIELDS = [
  "customer",
  "customerReference",
  "tradeDirection",
  "freightMode",
  "loadType",
  "serviceType",
  "shipper",
  "consignee",
  "agent",
  "agentPic",
  "incotermOrigin",
  "incotermDestination",
  "cargoOrigin",
  "origin",
  "pol",
  "pod",
  "destination",
  "shippingLine",
  "hsCode",
  "cargoDescription",
] as const;

/**
 * The fields ticked when the step opens: all but the Customer Reference - a new job is a new order,
 * whose reference the customer gives anew (owner's answer Q5). It can still be ticked.
 */
export const DEFAULT_COPY_FIELDS: ReadonlySet<string> = new Set(COPYABLE_FIELDS.filter((key) => key !== "customerReference"));

/**
 * What a copy sends of the source: each ticked field it has filled in, over what a blank job starts
 * with (an Import by Sea, unless direction and mode are copied); the Origin apart, set by an update
 * after the create. `copied` lists the fields the request took, for the links of copied names.
 */
export function copyRequest(
  base: controllers.ShipmentCreateRequest,
  source: ShipmentItem,
  selected: ReadonlySet<string>,
): { request: controllers.ShipmentCreateRequest; copied: string[]; origin: string } {
  const request = { ...base };
  const copied: string[] = [];
  let origin = "";
  for (const key of COPYABLE_FIELDS) {
    if (!selected.has(key)) continue;
    const val = getFieldValue(source, key).trim();
    if (!val) continue;
    if (key === "origin") {
      origin = val;
      continue;
    }
    request[key] = val;
    copied.push(key);
  }
  return { request, copied, origin };
}

// What a create from a quote made of the quote and of its cost lines, as the result words it.
// Null for a step that did not work.
function quoteOutcome(link: interfaces.QuoteLinkOutcome | undefined): string | null {
  if (!link?.linked) return null;
  if (link.becameWon) return "quote marked Won";
  if (link.note) return `quote linked (${link.note})`;
  return link.quoteStatus === "won" ? "quote was already Won" : "quote linked";
}

function costsOutcome(costs: interfaces.CostImportOutcome | undefined): string | null {
  if (!costs || costs.error) return null;
  const lines = costs.buying + costs.selling;
  return lines ? `${lines} cost line${lines === 1 ? "" : "s"} copied` : "no cost lines to copy";
}

/** The Co-Loading sailing the quote named: the shipment is on it. Null where it named none, or where something of it is to be said (the "created" step). */
const sailingOutcome = (s: interfaces.QuotedSailingOutcome | undefined): string | null => (s?.linked ? `put on ${s.sailing}` : null);
const sailingToSay = (s: interfaces.QuotedSailingOutcome | undefined): boolean => !!s && (!s.linked || !!s.notes?.length);

export const NUMBER_GIVEN_ON_CREATE = "The job number is given when the job is created";

/**
 * The dialog's subtitle. No job number before the job exists: the server gives the number out when
 * it stores the job (and its letters by the mode and load type it is created with), so a number
 * shown in advance was often not the one the job got (User Council O20/E17, owner's answer Q33).
 */
export function wizardSubtitle(step: WizardStep, sourceJob: string, createdJob: string): string {
  if (step === "ask-copy") return NUMBER_GIVEN_ON_CREATE;
  if (step === "select-fields") return `From ${sourceJob} to a new job`;
  if (step === "confirm-costs") return `From ${sourceJob} to Costs Breakdown`;
  return `Job Number: ${createdJob}`;
}

/**
 * Creates the copy with the copied names linked to the records they name. A party deleted from the
 * Customer Database since the source was made is refused by id: the copy then takes its name as text
 * only, and the other parties keep their links. Each try has a link less, so the tries end.
 */
export async function createLinked(
  create: CreateShipmentWizardProps["createShipment"],
  request: controllers.ShipmentCreateRequest,
  links: Partial<controllers.ShipmentCreateRequest>,
): Promise<controllers.ShipmentCreateResponse> {
  try {
    return await create({ ...request, ...links });
  } catch (err) {
    const kept = isAPIError(err) && err.code === ErrCode.InvalidArgument ? withoutUnknownParty(links, err.message) : null;
    if (!kept) throw err;
    return createLinked(create, request, kept);
  }
}

export const CreateShipmentWizard = ({
  open,
  onClose,
  createShipment,
  isCreating,
  fromQuote = null,
  anotherFromQuote = false,
}: CreateShipmentWizardProps) => {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const toast = useToast();
  // The Exchange sheet converts the quote's totals where the quote stores no rate of its own.
  const exchange = useCurrentExchangeRates();

  const [step, setStep] = useState<WizardStep>("ask-copy");
  const [copyMode, setCopyMode] = useState<"shipment" | "quote">("shipment");
  // The shipment picked in "Copy from Shipment", whole, as the picker found it on the server: any
  // shipment of the company, not only the newest the list has loaded.
  const [source, setSource] = useState<ShipmentItem | null>(null);
  // The sales quote picked in "Copy from Quote" - an open, expired or Won quote of the company, or the
  // one the wizard was opened for: its reference, and the whole of it as the server had it when picked.
  const [pickedRef, setPickedRef] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<SalesQuote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  // The shipment the server refused to add another to: the picked quote already has it (HTTP 409).
  const [refusedFor, setRefusedFor] = useState<{ id: string; jobNumber: string } | null>(null);
  // "Create another shipment from this quote" is ticked.
  const [another, setAnother] = useState(false);
  // What the server answered to a create from a quote, while the result step shows it.
  const [created, setCreated] = useState<controllers.ShipmentCreateResponse | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set(DEFAULT_COPY_FIELDS));
  const [copyEstimatedCosts, setCopyEstimatedCosts] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // A picked quote is read as it is stored now: the picker's list may be from before a colleague
  // changed it. Only the answer for the quote picked last counts.
  const readSalesQuote = useReadSalesQuote();
  const lastRead = useRef(0);
  const readQuote = useCallback(
    async (reference: string | null) => {
      const read = ++lastRead.current;
      setPickedRef(reference);
      setSelectedQuote(null);
      setQuoteError("");
      setRefusedFor(null);
      if (!reference) return;
      try {
        const quote = await readSalesQuote(reference);
        if (read === lastRead.current) setSelectedQuote(toSalesQuote(quote));
      } catch (err) {
        if (read === lastRead.current) setQuoteError(quoteProblem(err).reason);
      }
    },
    [readSalesQuote],
  );

  // Opened for one quote: it is picked, as if found in the picker.
  useEffect(() => {
    if (!open || !fromQuote) return;
    setCopyMode("quote");
    void readQuote(fromQuote);
    if (anotherFromQuote) setAnother(true);
  }, [open, fromQuote, anotherFromQuote, readQuote]);

  // Another quote is another question: what was answered or ticked for the last one goes.
  const pickQuote = (reference: string | null) => {
    void readQuote(reference);
    setAnother(false);
  };

  // The next step puts something else under the pointer: the second click of a double-click on a
  // step's button unticked a field there, or closed the dialog from beside it.
  const goToStep = (next: WizardStep) => {
    swallowSecondClick(window, { everyClick: true });
    setStep(next);
  };

  // The shipment the picked quote already has: as the quote says, or as the server said when it
  // refused - a colleague may have created it after the quote was read.
  const existing =
    refusedFor ??
    (selectedQuote?.shipmentId && selectedQuote.shipmentJobNumber
      ? { id: selectedQuote.shipmentId, jobNumber: selectedQuote.shipmentJobNumber }
      : null);

  // Why the picked quote cannot be made into a shipment (it is Lost or Replaced) - by the status it
  // is shown with.
  const blocked = selectedQuote ? shipmentFromQuoteBlockedText(selectedQuote.status) : null;
  const leftOutUn = selectedQuote ? unNumberLeftOut(selectedQuote.data) : null;

  const sourceJob = source?.jobNumber ?? "";

  // Back to what a newly opened wizard shows.
  const reset = () => {
    setStep("ask-copy");
    setCopyMode("shipment");
    setSource(null);
    pickQuote(null);
    setCreated(null);
    setSelectedFields(new Set(DEFAULT_COPY_FIELDS));
    setCopyEstimatedCosts(false);
  };

  // Takes no argument: as the handler of a click it must not pass the click on as a shipment.
  const resetAndClose = () => {
    reset();
    onClose();
  };

  // Closes to show a shipment: the one just created, or the one the picked quote already has.
  const closeAndOpen = (shipmentId: string) => {
    reset();
    onClose(shipmentId);
  };

  const baseRequest = (): controllers.ShipmentCreateRequest => {
    // No job number: the server gives the shipment the next free one when it is stored (none is
    // shown before - wizardSubtitle). No Created By
    // either: the server stamps it from the signed-in user, who is also its Person In Charge
    // (a person is kept by e-mail, in lower case).
    return {
      tradeDirection: "Import",
      freightMode: "Sea Freight",
      department: "Operation Department",
      status: "Booking Confirmation Pending [IMP]",
      personInCharge: (user?.email ?? "").trim().toLowerCase(),
    };
  };

  const handleCreateBlank = async () => {
    setSubmitting(true);
    try {
      const result = await createShipment(baseRequest());
      toast.success(`Shipment ${result.shipment.jobNumber} created`);
      closeAndOpen(result.shipment.id);
    } catch (err) {
      toast.error(`Failed to create shipment - ${apiErrorMessage(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateWithCopy = async () => {
    if (!source) return;
    setSubmitting(true);

    // The server gives the copy the starting status of its direction and the job number of its mode
    // and load type when it stores it: no renumbering afterwards.
    const { request, copied, origin: originValue } = copyRequest(baseRequest(), source, selectedFields);

    let newId: string;
    try {
      newId = (await createLinked(createShipment, request, copiedLinks(source, copied))).shipment.id;
    } catch (err) {
      toast.error(`Failed to create shipment - ${apiErrorMessage(err)}`);
      setSubmitting(false);
      return;
    }
    // The shipment exists from here on: a later step that fails is reported as such, so nobody
    // creates it a second time.
    const failed: string[] = [];
    if (originValue) {
      try {
        await api.shipments.shipmentUpdate(newId, { origin: originValue });
      } catch {
        failed.push("setting the origin");
      }
    }
    // The server copies the source's estimates in one go, each row as it is (its quantity, words
    // and vendor), all of them or none.
    let copiedCosts: number | null = null;
    if (copyEstimatedCosts) {
      try {
        copiedCosts = (await api.invoicing.invoicingCopyEstimates(newId, { fromShipmentId: source.id })).copied;
      } catch (err) {
        failed.push(`copying estimated costs (${apiErrorMessage(err)})`);
      }
    }
    setSubmitting(false);
    if (failed.length) toast.error(`Shipment created, but ${failed.join(" and ")} failed`);
    else toast.success(copiedCosts === null ? "Shipment created" : `Shipment created - ${copiedCosts} estimated cost line${copiedCosts === 1 ? "" : "s"} copied`);
    closeAndOpen(newId);
  };

  // Create a shipment from the quote: the mapped fields and cargo lines go in the create call,
  // and the server does the rest - it tells the quote, which becomes Won, and copies the quote's
  // cost lines into Costs Breakdown. Its answer says how each of those went.
  const handleCreateFromQuote = async () => {
    if (!selectedQuote) return;
    setSubmitting(true);

    const request: controllers.ShipmentCreateRequest = {
      ...baseRequest(),
      ...quoteToCreateRequest(selectedQuote.quoteNumber, selectedQuote.data, exchange.rates, exchange),
      expectedQuoteDataVersion: selectedQuote.dataVersion,
      allowSecondShipment: (existing && another) || undefined,
    };

    try {
      const result = await createShipment(request);
      const done = [quoteOutcome(result.quoteLink), costsOutcome(result.costImport)];
      if (done.every(Boolean) && !result.detailRowsError && !sailingToSay(result.quotedSailing)) {
        toast.success(`Shipment created from ${selectedQuote.quoteNumber} - ${[...done, sailingOutcome(result.quotedSailing)].filter(Boolean).join(", ")}`);
        closeAndOpen(result.shipment.id);
      } else {
        setCreated(result);
        setStep("created");
      }
    } catch (err) {
      // The quote already has a shipment and nothing was created: the wizard names that shipment
      // and asks before it makes another.
      if (isAPIError(err) && err.code === ErrCode.AlreadyExists && typeof err.details?.shipmentId === "string") {
        setRefusedFor({ id: err.details.shipmentId, jobNumber: String(err.details.jobNumber ?? "") });
        setAnother(false);
      } else if (isAPIError(err) && err.code === ErrCode.Aborted) {
        // The quote was changed since it was read here, and nothing was created: it is shown as it is now.
        toast.error(`Shipment not created - ${apiErrorMessage(err)}. Check it as it is now and create the shipment again.`);
        await readQuote(selectedQuote.quoteNumber);
      } else {
        toast.error(`Shipment not created - ${apiErrorMessage(err)}`);
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Tells the quote once more that the shipment was created from it - the step of the create
  // that failed - so an open quote still becomes Won.
  const retryQuoteLink = async () => {
    if (!created) return;
    setRetrying(true);
    let quoteLink: interfaces.QuoteLinkOutcome;
    try {
      const synced = await api.shipments.shipmentQuoteLink(created.shipment.id, { markWon: true });
      quoteLink = synced.found
        ? { linked: synced.shipmentId !== null, becameWon: synced.becameWon, quoteStatus: synced.status, note: synced.note ?? undefined }
        : { linked: false, becameWon: false, quoteStatus: null, error: `quote ${synced.quoteNumber} could not be linked` };
      invalidateQuoteLists(queryClient);
    } catch (err) {
      quoteLink = { linked: false, becameWon: false, quoteStatus: null, error: apiErrorMessage(err) };
    }
    setCreated({ ...created, quoteLink });
    setRetrying(false);
  };

  const toggleField = (key: string) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const busy = submitting || isCreating;

  const title =
    step === "ask-copy"
      ? "New Shipment"
      : step === "select-fields"
        ? "Select Fields to Copy"
        : step === "confirm-costs"
          ? "Copy Estimated Costs?"
          : "Shipment Created";

  const subtitle = wizardSubtitle(step, sourceJob, created?.shipment.jobNumber ?? "");

  // What worked of a create from a quote; the result step lists the rest.
  const createdQuote = quoteOutcome(created?.quoteLink);
  const createdCosts = costsOutcome(created?.costImport);
  const createdDone = [createdQuote, createdCosts, sailingOutcome(created?.quotedSailing)].filter(Boolean);

  const footer =
    step === "ask-copy" ? (
      <div className="flex justify-end gap-2">
        <Button onClick={resetAndClose}>Cancel</Button>
        <Button onClick={handleCreateBlank} loading={busy}>
          Create Blank
        </Button>
        {copyMode === "shipment" && source && (
          <Button type="primary" onClick={() => goToStep("select-fields")}>
            Next &mdash; Select Fields
          </Button>
        )}
        {copyMode === "quote" && selectedQuote && (
          // Not before the Exchange sheet is in: the quote's totals would be worked out without it.
          <Button type="primary" onClick={handleCreateFromQuote} loading={busy} disabled={exchange.isLoading || !!blocked || (!!existing && !another)}>
            Create from Quote
          </Button>
        )}
      </div>
    ) : step === "select-fields" ? (
      <div className="flex justify-end gap-2">
        <Button onClick={() => goToStep("ask-copy")}>Back</Button>
        <Button
          type="primary"
          disabled={selectedFields.size === 0}
          onClick={() => goToStep("confirm-costs")}
        >
          Next &mdash; Estimated Costs
        </Button>
      </div>
    ) : step === "confirm-costs" ? (
      <div className="flex justify-end gap-2">
        <Button onClick={() => goToStep("select-fields")}>Back</Button>
        <Button type="primary" onClick={handleCreateWithCopy} loading={busy}>
          Create Shipment
        </Button>
      </div>
    ) : (
      <div className="flex justify-end gap-2">
        <Button type="primary" onClick={() => created && closeAndOpen(created.shipment.id)}>
          Open Shipment
        </Button>
      </div>
    );

  return (
    <AppModal open={open} onClose={resetAndClose} title={title} subtitle={subtitle} size="medium" footer={footer}>
      {step === "ask-copy" && (
        <>
          <p className="text-[13px] text-slate-700 mb-4">Would you like to copy data from a previous shipment or a quote?</p>

          <Segmented
            block
            className="mb-4"
            value={copyMode}
            onChange={(v) => {
              setCopyMode(v as "shipment" | "quote");
              setSource(null);
              pickQuote(null);
            }}
            options={[
              { label: "Copy from Shipment", value: "shipment" },
              { label: "Copy from Quote", value: "quote" },
            ]}
          />

          {copyMode === "shipment" ? (
            <>
              <label className={`block ${LABEL_TEXT} mb-1`}>Copy from Job Number</label>
              {/* Searched on the server, so an old shipment can be copied too. */}
              <ShipmentPicker value={source} onChange={setSource} />
              {/* The copied shipment's customer's credit warning and prepayment terms, as for a quote (mock test
                  council n5): for the operator to read before creating, never a stop. Only while the
                  customer is copied (User Council O9): a copy without it is no job of that customer. */}
              {source?.customerId && selectedFields.has("customer") && (
                <CreditWarning customerId={source.customerId} showPrepayment className="mt-3" />
              )}
            </>
          ) : (
            <>
              <label className={`block ${LABEL_TEXT} mb-1`}>Copy from Quote Number</label>
              {/* Open, expired and Won quotes: the shipment makes one not Won yet Won. */}
              <QuotePicker
                value={selectedQuote ?? (pickedRef ? { quoteNumber: pickedRef } : null)}
                onChange={(quote) => pickQuote(quote?.quoteNumber ?? null)}
                statuses={SHIPMENT_SOURCE_STATUSES.join(",")}
              />
              {pickedRef && !selectedQuote && !quoteError && <div className={`${HINT} mt-2`}>Loading {pickedRef}…</div>}
              {quoteError && <Alert className="mt-3" type="error" showIcon message={`${pickedRef} - ${quoteError}`} />}

              {selectedQuote && (
                <div className="mt-4 border border-slate-200 bg-slate-50 rounded-xl px-4 py-3.5">
                  <div className="flex items-center gap-2 mb-3">
                    <span className={LABEL_TEXT}>Data to transfer</span>
                    <Badge tone="i" className={REF}>{selectedQuote.quoteNumber}</Badge>
                    <QuoteStatusPill status={selectedQuote.status} />
                  </div>
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                    {quotePreview(selectedQuote.data, exchange.rates, exchange).map((item) => (
                      <div key={item.label}>
                        <div className={LABEL_TEXT}>{item.label}</div>
                        <div className="text-[13px] font-semibold text-slate-900">{item.value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {selectedQuote && <ExchangeRatesError exchange={exchange} className="mt-3" />}
              {/* The quote's customer's credit warning (Council Outlay 10, D21) and its prepayment terms (D22):
                  for the operator to read before creating, never a stop. */}
              {selectedQuote?.data.customerId && <CreditWarning customerId={selectedQuote.data.customerId} showPrepayment className="mt-3" />}

              {/* A quote the wizard is opened for may be one no shipment is made from: the picker never offers one. */}
              {blocked && <Alert className="mt-3" type="warning" showIcon message={blocked} />}
              {!blocked && leftOutUn && <Alert className="mt-3" type="warning" showIcon message={leftOutUn} />}
              {selectedQuote && !blocked && selectedQuote.status !== "won" && (
                <Alert className="mt-3" type="info" showIcon message={`Creating the shipment marks ${selectedQuote.quoteNumber} Won.`} />
              )}

              {existing && (
                <Alert
                  className="mt-3"
                  type="warning"
                  showIcon
                  message={
                    <>
                      Shipment {existing.jobNumber} was already created from this quote.{" "}
                      <button
                        type="button"
                        onClick={() => closeAndOpen(existing.id)}
                        className="font-semibold underline bg-transparent border-none p-0 cursor-pointer"
                      >
                        Open {existing.jobNumber}
                      </button>
                    </>
                  }
                  description={
                    <Checkbox checked={another} onChange={(e) => setAnother(e.target.checked)}>
                      <span className="text-xs">Create another shipment from this quote</span>
                    </Checkbox>
                  }
                />
              )}
            </>
          )}
        </>
      )}

      {step === "created" && created && (
        <>
          <p className="text-[13px] text-slate-700 mb-3">
            Shipment <strong className="text-slate-900">{created.shipment.jobNumber}</strong> was created from{" "}
            {selectedQuote?.quoteNumber}
            {createdDone.length > 0 && ` - ${createdDone.join(", ")}`}.
          </p>
          <div className="space-y-2">
            {!createdQuote && (
              <Alert
                type="warning"
                showIcon
                message="Shipment created, but the quote could not be told"
                description={created.quoteLink?.error}
                action={
                  <Button size="small" loading={retrying} onClick={retryQuoteLink}>
                    Retry
                  </Button>
                }
              />
            )}
            {!createdCosts && (
              <Alert
                type="warning"
                showIcon
                message="Shipment created, but the quote's costs were not copied - use Copy from quote on the Costs tab"
                description={created.costImport?.error}
              />
            )}
            {created.quotedSailing && !created.quotedSailing.linked && (
              <Alert
                type="warning"
                showIcon
                message={`Shipment created, but it is not on ${created.quotedSailing.sailing}: it is on the waiting list${created.quotedSailing.told ? ", and its coordinators were told" : ""}`}
                description={created.quotedSailing.note}
              />
            )}
            {created.quotedSailing?.notes?.map((note) => <Alert key={note} type="info" showIcon message={note} />)}
            {created.detailRowsError && (
              <Alert type="warning" showIcon message="Shipment created, but some cargo lines were not saved" description={created.detailRowsError} />
            )}
          </div>
        </>
      )}

      {step === "select-fields" && (
        <>
          <div className="flex gap-1 mb-2 pb-2 border-b border-slate-100">
            <button
              onClick={() => setSelectedFields(new Set(COPYABLE_FIELDS))}
              className={`${BTN_GHOST} ${BTN_SM}`}
            >
              Select All
            </button>
            <button
              onClick={() => setSelectedFields(new Set())}
              className={`${BTN_GHOST} ${BTN_SM}`}
            >
              Deselect All
            </button>
          </div>

          <div className="max-h-64 overflow-y-auto -mx-1">
            {COPYABLE_FIELDS.map((key) => {
              const label = COLUMN_MAP.get(key)?.title ?? key;
              // A Load Type named by the job's mode, as every other screen names it (an air Full Load is a Single Shipment).
              const raw = source ? getFieldValue(source, key) : "";
              const val = key === "loadType" && source ? loadTypeLabel(raw, source.freightMode) : raw;
              return (
                <label
                  key={key}
                  className="flex items-center gap-3 px-1 py-1.5 rounded-md cursor-pointer hover:bg-slate-50"
                >
                  <Checkbox checked={selectedFields.has(key)} onChange={() => toggleField(key)} />
                  <span className="text-xs text-slate-700 w-36 shrink-0">{label}</span>
                  <span className="text-xs text-slate-500 truncate flex-1 min-w-0">
                    {val || <span className={`italic ${EMPTY}`}>empty</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </>
      )}

      {step === "confirm-costs" && (
        <>
          <p className="text-[13px] text-slate-700 mb-4">
            Would you like to also copy the estimated buying costs from <strong className="text-slate-900">{sourceJob}</strong>{" "}
            to the Costs Breakdown of the new shipment?
          </p>
          <label className="flex items-start gap-3 px-3 py-3 rounded-lg border border-slate-200 cursor-pointer hover:bg-slate-50">
            <Checkbox
              checked={copyEstimatedCosts}
              onChange={(e) => setCopyEstimatedCosts(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              <span className="block text-[13px] font-medium text-slate-900">Yes, copy estimated costs</span>
              <span className={`block ${HINT} mt-0.5`}>
                Each estimated buying cost becomes a row of its own, with its quantity, description and vendor. Real costs and selling costs are not copied.
              </span>
            </span>
          </label>
        </>
      )}
    </AppModal>
  );
};

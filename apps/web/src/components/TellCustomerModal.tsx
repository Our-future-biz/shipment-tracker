"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert, App, AutoComplete, Button, Input, Radio, Select } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { AppModal } from "@/components/AppModal";
import { useAskToDiscard } from "@/hooks/useAskToDiscard";
import { useShipmentSailingOnPage } from "@/hooks/useCoLoadingServices";
import { findContact, useCustomerContacts } from "@/hooks/useCustomerContacts";
import { useCustomer } from "@/hooks/useCustomers";
import { useNoticeWordings } from "@/hooks/useNoticeWordings";
import type { ShipmentItem } from "@/hooks/useShipments";
import { alreadyToldOf, shipmentTrackingKey, useTrackingActions, type ShipmentTracking } from "@/hooks/useShipmentTracking";
import { apiErrorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth/AuthContext";
import { mailtoLink } from "@/lib/mailto";
import { useToast } from "@/lib/toast";
import { HINT, LABEL_TEXT, LINK } from "@/styles/ui";
import {
  NOTICE_DATE_KEYS,
  NOTICE_KIND_OPTIONS,
  asksForPapers,
  datesBeforeEta,
  datesBeforeSailing,
  datesInText,
  datesTold,
  draftValues,
  fillDraft,
  fixedDates,
  missingDateOf,
  movedDatesText,
  notSailedYet,
  noticeDates,
  noticeDatesText,
  recordedKind,
  standardDraft,
  toTemplate,
  waitingDraft,
  waitsAfter,
  type NoticeDateKey,
  type NoticeDates,
  type NoticeKindValue,
  type NoticeLanguage,
} from "@/lib/customerDraft";

/** The told dates as the server names them. */
const SERVER_DATE = { eta: "etaPod", warehouse: "etaWarehouse", delivery: "plannedDelivery" } as const satisfies Record<NoticeDateKey, string>;

type Party = "customer" | "consignee";

/** An overseas agent among our customers: its notice is meant for the consignee (Council Outlay 17, D19). */
const isAgentCompany = (company: { roles: readonly string[] } | null | undefined): boolean => !!company?.roles.some((role) => role === "agent" || role === "handling_agent");

interface TellCustomerModalProps {
  shipment: ShipmentItem;
  tracking: ShipmentTracking;
  initialKind: NoticeKindValue;
  /** Who it is for, when that was chosen before the window opened. */
  initialParty?: Party;
  /** The checklist tick this notice comes with. */
  taskKey?: string;
  onClose: () => void;
}

/**
 * The app can't send e-mail: this drafts the message for the user's own mail program, or for a phone
 * call, and then records their word that the customer was told, with the dates the message gave.
 */
export function TellCustomerModal({ shipment, tracking, initialKind, initialParty, taskKey, onClose }: TellCustomerModalProps) {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { tellCustomer } = useTrackingActions(shipment.id);
  const { texts, ready, save } = useNoticeWordings();

  // The customer is an overseas agent and the consignee is a company of its own here: the notice goes to the consignee, unless the user says the agent.
  const customer = useCustomer(shipment.customerId).customer;
  const consigneeId = shipment.consigneeId !== shipment.customerId ? shipment.consigneeId : null;
  const consignee = useCustomer(consigneeId).customer;
  const mayChooseParty = !!consignee && isAgentCompany(customer);
  const [pickedParty, setPickedParty] = useState<Party | null>(initialParty ?? null);
  const party: Party = pickedParty ?? (mayChooseParty ? "consignee" : "customer");
  const toConsignee = party === "consignee";
  const { contacts } = useCustomerContacts((toConsignee ? consigneeId : shipment.customerId) ?? "");

  const [kind, setKind] = useState<NoticeKindValue>(initialKind);
  // The language the Customer Database has for whoever is told, until the user picks another.
  const [pickedLanguage, setLanguage] = useState<NoticeLanguage | null>(null);
  const language: NoticeLanguage = pickedLanguage ?? (toConsignee ? consignee : customer)?.language ?? "en";
  const [channel, setChannel] = useState("email");
  // Whom the e-mail goes to, and whom one spoke to on the phone: two fields, so an address
  // doesn't become a person's name on switching. Each is filled in once the contacts are here,
  // until the user types in it.
  const [to, setTo] = useState("");
  const [toTyped, setToTyped] = useState(false);
  const [spokeTo, setSpokeTo] = useState("");
  const [spokeToTyped, setSpokeToTyped] = useState(false);
  const [cc, setCc] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  // The draft the user wrote in is theirs: nothing loading later (their own wording, the contacts,
  // the dates read anew) fills it in again; another kind or language starts it afresh.
  // So is one copied or opened in their mail program. Null while neither; else the dates it was written with, which
  // are the ones the customer is told, whatever the job's become meanwhile (28 Dec 2026, no. 31).
  const [writtenWith, setWrittenWith] = useState<NoticeDates | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The customer was told the same already, as the server said on the first click: who and when, and that notice. The second click records it all the same; another kind is another thing to tell.
  const [refusedAsTold, setRefusedAsTold] = useState<{ kind: NoticeKindValue; id: string; words: string } | null>(null);
  const toldAlready = refusedAsTold?.kind === kind ? refusedAsTold : null;
  // Typed in the subject or the message, not only copied or opened in mail: closing asks before it is lost.
  const [typed, setTyped] = useState(false);
  const ask = useAskToDiscard({ saving: tellCustomer.isPending, unsaved: typed || !!note.trim(), onClose });
  const { modal } = App.useApp();

  const pic = toConsignee ? shipment.consigneeContact : shipment.customerPic;
  const picId = toConsignee ? shipment.consigneeContactId : shipment.customerPicContactId;
  const contact = useMemo(() => findContact(contacts, picId, pic), [contacts, picId, pic]);
  const contactName = contact ? [contact.firstName, contact.lastName].filter(Boolean).join(" ") || contact.name : (pic ?? "");
  // The Co-Loading sailing it is on now, as the page's header has read it (no request of its own): a roll notice, and one of changed dates, names it and its departure.
  const { sailing: sailingNow, takenOff, isRead: sailingRead } = useShipmentSailingOnPage(shipment);
  const rolledTo = kind === "rolled" || kind === "dates_changed" ? sailingNow : null;
  // On none, its own vessel and ETD are the sailing it was rolled to (a master job's new schedule), while it has not left.
  const ownSailing = sailingRead && !sailingNow && !shipment.actualDeparture;
  // Taken off a sailing and on none since: what stands on it is the old sailing's, so none is named as the new one.
  const waits = kind === "rolled" && ownSailing ? waitsAfter(shipment, takenOff) : null;
  const datesNow = useMemo(() => noticeDates(shipment, tracking.milestones), [shipment, tracking.milestones]);
  const values = useMemo(
    () => draftValues(shipment, tracking.milestones, language, contactName, user?.displayName || user?.email || "", rolledTo, writtenWith ?? datesNow, ownSailing && !waits, !!waits),
    [shipment, tracking.milestones, language, contactName, user?.displayName, user?.email, rolledTo, writtenWith, datesNow, ownSailing, waits],
  );
  // By phone the message is not used: what is said is what the dialog shows now.
  const told = writtenWith && channel === "email" ? datesTold(writtenWith, datesNow, `${subject}\n${message}`) : datesNow;
  const movedSince = movedDatesText(told, datesNow);
  const leftOut = waits ? NOTICE_DATE_KEYS.filter((key) => told[key]) : datesBeforeSailing(told, tracking.milestones, rolledTo);
  const leftOutByEta = datesBeforeEta(told, tracking.milestones, rolledTo);
  const draftKey = `${kind}:${language}`;
  // An arrival notice with no ETA (a delivery advice with no delivery date) tells the customer no date: it is
  // said above the message, and it is not marked as told until the date is there (SHP-1802).
  const missingDate = missingDateOf(kind, told);
  const notSailed = notSailedYet(kind, sailingNow);

  // The ETA and the delivery come with the tracking, the page reads the shipment again by itself: read the tracking with
  // it, and as the dialog opens (the Tasks panel's may be a minute old), so a date a colleague moved is seen here.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: shipmentTrackingKey(shipment.id) });
  }, [queryClient, shipment.id, shipment.estimatedArrival, shipment.etaWarehouse, shipment.plannedDeliveryDate]);

  // The customer's person in charge, once the contacts are here; the user can change it.
  useEffect(() => {
    if (!toTyped && contact?.email) setTo(contact.email.trim());
  }, [contact?.email, toTyped]);
  useEffect(() => {
    if (!spokeToTyped) setSpokeTo(contactName);
  }, [contactName, spokeToTyped]);

  // A kind and language start from its wording, filled in as far as what has loaded tells.
  useEffect(() => {
    if (writtenWith) return;
    const filled = fillDraft(waits ? waitingDraft(waits, language) : (texts[draftKey] ?? standardDraft(kind, language)), values);
    setSubject(filled.subject);
    setMessage(filled.message);
  }, [draftKey, kind, language, texts, values, waits, writtenWith]);

  // Another kind or language writes the message anew: one the user typed in is asked about first.
  const startAfresh = (pick: () => void) => {
    const go = () => {
      pick();
      setWrittenWith(null);
      setTyped(false);
    };
    if (!typed) return go();
    modal.confirm({
      title: "Write the message anew?",
      content: "What you typed in the subject and the message is then lost.",
      okText: "Write it anew",
      cancelText: "Keep my message",
      onOk: go,
    });
  };
  const pickKind = (next: NoticeKindValue) => startAfresh(() => setKind(next));
  const pickLanguage = (next: NoticeLanguage) => startAfresh(() => setLanguage(next));
  // Somebody else is told: their own contacts and language.
  const pickParty = (next: Party) =>
    startAfresh(() => {
      setPickedParty(next);
      setLanguage(null);
      setTo("");
      setToTyped(false);
      setSpokeToTyped(false);
      setCc([]);
      setRefusedAsTold(null);
    });
  // The message is as it stands: who it is for and its language no longer follow what is still being read.
  const keepWritten = () => {
    setWrittenWith((dates) => dates ?? datesNow);
    setPickedParty(party);
    setLanguage(language);
  };
  const keepTyped = () => {
    keepWritten();
    setTyped(true);
    ask.stay();
  };

  const keepWording = () => {
    const wording = toTemplate({ subject, message }, values, asksForPapers(kind));
    save.mutate(
      { ...texts, [draftKey]: wording },
      {
        onSuccess: () => {
          // A placeholder the user typed ({eta}) is filled in here too, not sent as it stands.
          const filled = fillDraft(wording, values);
          setSubject((now) => (now === subject ? filled.subject : now));
          setMessage((now) => (now === message ? filled.message : now));
          toast.success("Saved as your wording");
        },
        onError: (err) => toast.error(apiErrorMessage(err)),
      },
    );
  };

  const copy = () => {
    keepWritten();
    void navigator.clipboard.writeText(`${subject}\n\n${message}`).then(
      () => toast.success("Copied to clipboard"),
      () => toast.error("Could not copy the message"),
    );
  };

  const markTold = () => {
    setError(null);
    ask.stay();
    // The Communication log lists the dates the customer really got: those in the message, or, with no message, those not said to be left out.
    const notTold = [...leftOut, ...leftOutByEta];
    const given = channel === "email" ? datesInText(told, notTold, `${subject}\n${message}`, values.reference) : (Object.keys(SERVER_DATE) as NoticeDateKey[]).filter((key) => told[key] && !notTold.includes(key));
    tellCustomer.mutate(
      {
        kind: recordedKind(kind),
        party,
        channel,
        toldTo: (channel === "email" ? to : spokeTo).trim() || undefined,
        subject: channel === "email" ? subject.trim() || undefined : undefined,
        note: note.trim() || undefined,
        taskKey,
        dates: { etaPod: told.eta, etaWarehouse: told.warehouse, plannedDelivery: told.delivery },
        datesInMessage: given.map((key) => SERVER_DATE[key]),
        seenTold: toldAlready?.id ?? "",
      },
      {
        onSuccess: onClose,
        onError: (err) => {
          const already = alreadyToldOf(err);
          if (already) setRefusedAsTold({ kind, id: already, words: apiErrorMessage(err) });
          else setError(apiErrorMessage(err));
        },
      },
    );
  };

  const otherEmails = contacts.filter((c) => c.email.trim() && c.email.trim().toLowerCase() !== to.trim().toLowerCase()).map((c) => ({ value: c.email.trim(), label: c.email.trim() }));
  const toOptions = contacts.filter((c) => c.email.trim()).map((c) => ({ value: c.email.trim(), label: `${[c.firstName, c.lastName].filter(Boolean).join(" ") || c.name} <${c.email.trim()}>` }));
  // A left-out date stays on record as the last one known, so putting it right brings "Customer not told".
  const toldText = noticeDatesText(told);
  const leftOutText = [
    leftOut.length > 0 && `${waits ? "of the sailing it was on" : "before the new departure"}: ${noticeDatesText(told, leftOut)}`,
    leftOutByEta.length > 0 && `before the new ETA: ${noticeDatesText(told, leftOutByEta)}`,
  ]
    .filter(Boolean)
    .join("; ");
  const fixed = texts[draftKey] ? fixedDates(texts[draftKey]) : [];

  return (
    <AppModal
      open
      onClose={ask.close}
      title="Tell the customer"
      subtitle="This opens the message in your own email program. The app does not send email."
      size="large"
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {ask.leaving && (
            <span className="mr-auto self-center text-[13px] text-amber-700" role="alert">
              What you typed is not saved. Close again to discard it.
            </span>
          )}
          <Button onClick={ask.close} disabled={tellCustomer.isPending}>
            {ask.leaving ? "Discard" : "Cancel"}
          </Button>
          {channel === "email" && (
            <>
              <Button onClick={copy}>Copy</Button>
              <Button href={mailtoLink({ to, cc: cc.join(","), subject, message })} target="_blank" rel="noreferrer" onClick={keepWritten}>
                Open in mail
              </Button>
            </>
          )}
          <Button type="primary" loading={tellCustomer.isPending} disabled={!!missingDate || !!notSailed} title={missingDate ?? notSailed ?? undefined} onClick={markTold}>
            {toldAlready ? "Record again" : "Mark as told"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <Alert type="error" showIcon message={error} />}
        {toldAlready && <Alert type="warning" showIcon message={toldAlready.words} />}
        {missingDate && <Alert type="warning" showIcon message={missingDate} />}
        {notSailed && <Alert type="warning" showIcon message={notSailed} />}
        {movedSince && (
          <Alert
            type="warning"
            showIcon
            message={`The job's dates changed since this message was written: ${movedSince}`}
            description={
              <>
                Marking it told keeps the dates the message was written with.{" "}
                <button type="button" onClick={() => startAfresh(() => undefined)} className={`${LINK} cursor-pointer bg-transparent border-none p-0`}>
                  Write it again with the new dates
                </button>
              </>
            }
          />
        )}
        {/* By phone or another way there is no message: the dates are not to be told. */}
        {leftOutText && <Alert type="info" showIcon message={`${channel === "email" ? "Not in the message" : "Not to be told"}, as ${leftOutText}. Put them right in Shipment Details if the new dates are known.`} />}
        {mayChooseParty && (
          <fieldset className="mx-0 p-0 border-0 min-w-0">
            <legend className={`${LABEL_TEXT} p-0`}>Who is told</legend>
            <Radio.Group className="block mt-1" value={party} onChange={(e) => pickParty(e.target.value)} options={[{ value: "consignee", label: `Consignee: ${shipment.consignee}` }, { value: "customer", label: `Agent: ${shipment.customer}` }]} />
          </fieldset>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="notice-kind" className={LABEL_TEXT}>What</label>
            <Select id="notice-kind" className="w-full mt-1" value={kind} onChange={pickKind} disabled={!!taskKey} options={[...NOTICE_KIND_OPTIONS]} />
          </div>
          <fieldset className="m-0 p-0 border-0 min-w-0">
            <legend className={`${LABEL_TEXT} p-0`}>How</legend>
            <Radio.Group className="block mt-1" size="small" optionType="button" value={channel} onChange={(e) => setChannel(e.target.value)} options={[{ value: "email", label: "E-mail" }, { value: "phone", label: "Phone" }, { value: "other", label: "Other" }]} />
          </fieldset>
          <fieldset className="m-0 p-0 border-0 min-w-0">
            <legend className={`${LABEL_TEXT} p-0`}>Language</legend>
            <Radio.Group className="block mt-1" size="small" optionType="button" value={language} onChange={(e) => pickLanguage(e.target.value)} options={[{ value: "en", label: "English" }, { value: "cs", label: "Čeština" }]} />
          </fieldset>
        </div>
        {channel === "email" ? (
          <div>
            <label htmlFor="notice-to" className={LABEL_TEXT}>To</label>
            {/* A contact from the Customer Database, or any address typed in. */}
            <AutoComplete
              id="notice-to"
              className="w-full mt-1"
              maxLength={500}
              value={to}
              onChange={(next: string) => {
                setTo(next);
                setToTyped(true);
              }}
              options={toOptions}
              filterOption={(input, option) => String(option?.label ?? "").toLowerCase().includes(input.trim().toLowerCase())}
              placeholder={toOptions.length > 0 ? "Choose a contact or type an address" : "E-mail address"}
            />
          </div>
        ) : (
          <div>
            <label htmlFor="notice-spoke-to" className={LABEL_TEXT}>Who you spoke to</label>
            <Input
              id="notice-spoke-to"
              className="mt-1"
              maxLength={500}
              value={spokeTo}
              onChange={(e) => {
                setSpokeTo(e.target.value);
                setSpokeToTyped(true);
              }}
            />
          </div>
        )}
        {channel === "email" && (
          <>
            {otherEmails.length > 0 && (
              <div>
                <label htmlFor="notice-cc" className={LABEL_TEXT}>Copy</label>
                <Select id="notice-cc" className="w-full mt-1" mode="multiple" value={cc} onChange={setCc} options={otherEmails} placeholder="Anyone else at this company" />
              </div>
            )}
            <div>
              <label htmlFor="notice-subject" className={LABEL_TEXT}>Subject</label>
              <Input
                id="notice-subject"
                className="mt-1"
                maxLength={500}
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  keepTyped();
                }}
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="notice-message" className={LABEL_TEXT}>Message</label>
                <Button
                  size="small"
                  type="link"
                  disabled={!ready || !!waits}
                  title={waits ? "This wording is for a shipment that waits for another sailing: your own one for Rolled stays as it is." : undefined}
                  loading={save.isPending}
                  onClick={keepWording}
                >
                  Keep this as my wording
                </Button>
              </div>
              <Input.TextArea
                id="notice-message"
                className="mt-1"
                rows={9}
                value={message}
                onChange={(e) => {
                  setMessage(e.target.value);
                  keepTyped();
                }}
              />
              {fixed.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  className="mt-1"
                  message={`Your own wording has ${fixed.join(", ")} written in it, the same for every job`}
                  description="For each job's own date, write {eta}, {warehouse} or {delivery} in its place and keep the wording again."
                />
              )}
              <p className={`${HINT} m-0 mt-1`}>A long message may be cut by a mail program: use Copy then. Attach files in your mail program.</p>
            </div>
          </>
        )}
        <div>
          <label htmlFor="notice-note" className={LABEL_TEXT}>Note (kept here, not sent)</label>
          <Input id="notice-note" className="mt-1" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className={`${HINT} m-0`}>
          {leftOutText
            ? "Once the dates left out are put right, you are reminded to tell the customer the new ones."
            : toldText
              ? `Marking it told keeps these dates: ${toldText}. If one moves later, you are told.`
              : "This job has no ETA or delivery date to keep yet."}
        </p>
      </div>
    </AppModal>
  );
}

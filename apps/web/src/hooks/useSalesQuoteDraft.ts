"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMessages } from "@/lib/toast";
import { useQueryClient } from "@tanstack/react-query";
import { api, clientForBody } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import type { SalesQuoteData } from "@/app/sales/_lib/types";
import { asData, followStored, rebaseChanges, unsavedChanges } from "@/app/sales/_lib/salesQuote";
import { isContactGone, quoteProblem, type QuoteProblem } from "@/app/sales/_lib/quoteProblem";
import { CONTACT_GONE, customerCopiesUnsaved, followStoredCustomer, withoutGoneContact } from "@/app/sales/_lib/quoteCustomer";
import { invalidateQuoteLists } from "./useSalesQuotes";
import { salesQuoteKeys } from "@/hooks/salesQueryKeys";
import { customerContactsKey } from "@/hooks/useQuoteCustomerFields";

// A change is sent once the user has stopped editing for this long.
const AUTOSAVE_DELAY_MS = 700;


// One key for the toast about a refused save: a refusal repeated with every change refreshes that
// toast instead of stacking a new one each time.
const SAVE_TOAST_KEY = "quote-save";
// Its own box: the save that follows a contact that was not taken goes through, and must not take the message down.
const CONTACT_TOAST_KEY = "quote-contact";

type QuoteLoadState =
  | { status: "loading" | "ready" | "notFound" }
  | { status: "error"; problem: QuoteProblem };

interface QuoteSaveState {
  /** saved: the server has every change. unsaved: changes are waiting. saving: a request is in flight. */
  status: "saved" | "unsaved" | "saving";
  /** Why the last save was refused. Stays until a save succeeds or the stored quote is loaded again. */
  problem: QuoteProblem | null;
}

const SAVED: QuoteSaveState = { status: "saved", problem: null };

/**
 * One request to an endpoint that changes what the server owns of a quote: its status, validity
 * or owner. It is handed the version of the document the page is based on, for an endpoint that
 * takes one.
 */
type QuoteAction = (expectedDataVersion: number) => Promise<{ quote: interfaces.SalesQuoteItem }>;

// Loads one sales quote and owns its edited copy while the quote page is open. The page reads and
// writes the quote through this hook only, so every rule of safe saving lives here: nothing is
// sent before the user changes something, one request at a time, each save names the version it
// is based on, and a refused save is never hidden. Status, validity, owner and history are not
// part of what is edited: the server owns them, the page changes them with `act` and shows them
// from `quote`.
export function useSalesQuoteDraft(ref: string) {
  const queryClient = useQueryClient();
  // antd's message API itself rather than useToast(): it is the same object on every render,
  // which the leave effect below needs - it must run when the page is left, not on each render -
  // and it lets a toast be replaced and taken down by its key.
  const message = useMessages();

  const [load, setLoad] = useState<QuoteLoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<SalesQuoteData>({});
  // The quote as the server last returned it. Null until it is loaded.
  const [quote, setQuote] = useState<interfaces.SalesQuoteItem | null>(null);
  const [save, setSave] = useState<QuoteSaveState>(SAVED);
  const [savedAt, setSavedAt] = useState("");
  // When (this browser's clock, ms) the page last had the quote from the server: loaded, saved or
  // changed by an action. What was read of the Customer Database before then is older than the
  // quote's own copies of it (useQuoteCustomerLive).
  const [syncedAt, setSyncedAt] = useState(0);
  // Changes kept aside when the latest version was loaded after a conflict, to re-apply on top.
  const [pending, setPending] = useState<Partial<SalesQuoteData> | null>(null);
  // The stored document those changes were made against: they are re-applied line by line on top of
  // the latest version, so a line only the other change touched stays as it has it (rebaseChanges).
  const pendingBase = useRef<SalesQuoteData>({});

  // The working copy behind the rendered state. The autosave timer, the unload handlers and a
  // request that finishes after the page was left need the latest values, not those of a past render.
  const session = useRef({
    draft: {} as SalesQuoteData,
    // The stored document the draft is based on, as the server last returned it, with the copies
    // the page followed from the Customer Database since (follow).
    base: {} as SalesQuoteData,
    // The stored document exactly as the server last returned it, without those followed copies.
    stored: {} as SalesQuoteData,
    // dataVersion of the stored document the draft is based on, sent with every save as
    // expectedDataVersion. Null while no quote is loaded.
    version: null as number | null,
    // Each change by the user bumps `revision`; the draft counts as unsaved until the server has
    // acknowledged that revision. Loading alone never bumps it, so opening a quote sends nothing.
    revision: 0,
    savedRevision: 0,
    save: SAVED,
    timer: null as ReturnType<typeof setTimeout> | null,
    // The save that is waiting for its turn or running; a save asked for meanwhile joins it.
    inFlight: null as Promise<QuoteSaveState> | null,
    // The last request about this quote that was asked for; the next one starts when it is done.
    queue: Promise.resolve() as Promise<unknown>,
    // The quote is being deleted (remove): a save that is running finishes its request and sends
    // nothing after it, unless the server refuses the delete.
    discarding: false,
    mounted: false,
  });

  const show = useCallback(
    (next: QuoteSaveState) => {
      // The toast about a refused save must not outlast the refusal.
      if (session.current.save.problem && !next.problem) message.destroy(SAVE_TOAST_KEY);
      session.current.save = next;
      setSave(next);
    },
    [message],
  );

  // The form is filled from this request only, never from a remembered copy: that copy can be
  // older than the stored quote, and saving it back would undo somebody's newer change.
  useEffect(() => {
    // Loaded already and the effect merely runs again (Fast Refresh while the app runs in dev
    // mode): fetching again would replace the draft and drop what the user is typing.
    if (session.current.version !== null) return;
    let cancelled = false;
    api.quotes.salesQuoteGet(ref).then(
      (res) => {
        if (cancelled) return;
        const s = session.current;
        s.draft = asData(res.quote.data);
        s.base = s.draft;
        s.stored = s.draft;
        s.version = res.quote.dataVersion;
        queryClient.setQueryData(salesQuoteKeys.one(ref), res);
        setDraft(s.draft);
        setQuote(res.quote);
        setSavedAt(res.quote.updatedAt);
        setSyncedAt(Date.now());
        setLoad({ status: "ready" });
      },
      (err) => {
        if (cancelled) return;
        const problem = quoteProblem(err);
        setLoad(problem.kind === "notFound" ? { status: "notFound" } : { status: "error", problem });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [ref, attempt, queryClient]);

  // Saves and lifecycle actions go out one at a time, in the order they were asked for: each is
  // decided by the server on what the one before it left, and may move the version the next one
  // has to name.
  const enqueue = useCallback(<T>(request: () => Promise<T>): Promise<T> => {
    const s = session.current;
    const done = s.queue.then(request);
    s.queue = done.catch(() => undefined);
    return done;
  }, []);

  const stopTimer = useCallback(() => {
    const s = session.current;
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
  }, []);

  // What an answer of the server says about the quote is taken over: the quote itself, and into
  // the draft the keys only the server writes - status, dates, validity, owner, history - so the
  // page and the printed quotation show what is stored, also after a colleague changed it. The
  // draft is not edited by that: nothing is marked unsaved, and what the user typed stays.
  // The lists of quotes are marked out of date; they are read again at once only after an action
  // (`refetchLists`), not after every autosave - that would reload them with each pause in typing.
  // `sent`: the draft the answer is for (a save's), when it is not the document last returned.
  const adopt = useCallback(
    (stored: interfaces.SalesQuoteItem, { refetchLists = false, sent }: { refetchLists?: boolean; sent?: SalesQuoteData } = {}) => {
      const s = session.current;
      const data = asData(stored.data);
      const seen = sent ?? s.base;
      // What this page's changes are made against stays the version it is based on: against a document
      // a colleague saved meanwhile, "Re-apply my changes" would take theirs for changes made here.
      if (stored.dataVersion === s.version) s.base = data;
      s.stored = data;
      // A quote whose prices are closed keeps them as stored, on every save: the draft follows
      // them too, so the page never shows prices the quote does not hold. Who the quote is for is
      // taken as stored as well - the server names an open quote's customer and contact person as
      // the Customer Database has them - unless the user has changed it since.
      const next = followStoredCustomer(followStored(s.draft, data, stored.status), seen, data);
      s.draft = next;
      setDraft(next);
      setQuote(stored);
      setSavedAt(stored.updatedAt);
      setSyncedAt(Date.now());
      queryClient.setQueryData(salesQuoteKeys.one(ref), { quote: stored });
      if (refetchLists) invalidateQuoteLists(queryClient);
      else invalidateQuoteLists(queryClient, { refetchType: "none" });
    },
    [ref, queryClient],
  );

  // The draft's contact person has no record any more: the one the quote was stored with stays as text,
  // one just picked from an older list is not taken and the stored one comes back, which is said.
  const dropGoneContact = useCallback(() => {
    const s = session.current;
    const { patch, refused } = withoutGoneContact(s.draft, s.stored);
    s.draft = { ...s.draft, ...patch };
    setDraft(s.draft);
    if (!refused) return;
    if (s.draft.customerId) void queryClient.invalidateQueries({ queryKey: customerContactsKey(s.draft.customerId) });
    message.error({ key: CONTACT_TOAST_KEY, content: `${s.mounted ? "" : `${ref}: `}Not saved - ${CONTACT_GONE}` });
  }, [ref, message, queryClient]);

  // Sends the draft until the server has the latest change or refuses one.
  const send = useCallback(async () => {
    const s = session.current;
    // After a conflict nothing more is sent - only loading the stored quote again ends it.
    while (s.version !== null && !s.discarding && s.revision !== s.savedRevision && s.save.problem?.kind !== "conflict") {
      const revision = s.revision;
      show({ ...s.save, status: "saving" });
      const body = { data: s.draft, expectedDataVersion: s.version };
      try {
        // Sent so it outlives the page (keepalive) whenever the quote fits that request's limit.
        const res = await clientForBody(body).quotes.salesQuoteSave(ref, body);
        s.version = res.quote.dataVersion;
        s.savedRevision = revision;
        adopt(res.quote, { sent: body.data });
        show({ status: s.revision === revision ? "saved" : "unsaved", problem: null });
      } catch (err) {
        // Only the contact person was refused: everything else that was changed is still to be saved, at once.
        // Never refused twice: the next request names the stored contact, or none.
        if (isContactGone(err) && body.data.customerContactId) {
          if (s.draft.customerContactId === body.data.customerContactId) dropGoneContact();
          continue;
        }
        const problem = quoteProblem(err);
        // The remembered copy is now known to be older than the stored quote.
        if (problem.kind === "conflict") queryClient.removeQueries({ queryKey: salesQuoteKeys.one(ref) });
        show({ status: "unsaved", problem });
        break;
      }
      // Edited again during the request: the autosave timer will send that. Without a timer
      // (Save was pressed, the page is being left) it goes out right away.
      if (s.timer) break;
    }
    return s.save;
  }, [ref, queryClient, show, adopt, dropGoneContact]);

  // Saves what is waiting. Only one save waits or runs: a call made meanwhile joins it, and it
  // then sends whatever changed since.
  const flush = useCallback(() => {
    const s = session.current;
    stopTimer();
    s.inFlight ??= enqueue(send).finally(() => {
      s.inFlight = null;
    });
    return s.inFlight;
  }, [enqueue, send, stopTimer]);

  // A refused save is told as a toast too. The header and the banner that show it are at the top of
  // the page, out of sight for somebody working further down, who would go on typing into a quote
  // that is no longer saved. After a conflict nothing more is sent, so every further change is
  // answered this way. Not once the page was left: the leave effect below has its own words then.
  // Nor a refusal the page no longer shows: the draft was dropped while the request was on its
  // way (remove), and a toast raised after that would outlast the refusal - over a quote that
  // is being deleted.
  const announce = useCallback(
    (result: QuoteSaveState) => {
      const s = session.current;
      if (result.problem && s.save.problem === result.problem && s.mounted) {
        message.error({ key: SAVE_TOAST_KEY, content: `${ref} is not being saved - ${result.problem.reason}` });
      }
      return result;
    },
    [ref, message],
  );

  // The one way the page edits the quote. Call it for changes made by the user only: every call
  // marks the quote as edited and leads to a save.
  const change = useCallback(
    (patch: Partial<SalesQuoteData>) => {
      const s = session.current;
      // No loaded quote, no draft - an empty or half-loaded form must never reach the server.
      if (s.version === null) return;
      s.draft = { ...s.draft, ...patch };
      s.revision += 1;
      setDraft(s.draft);
      if (s.save.status === "saved") show({ ...s.save, status: "unsaved" });
      stopTimer();
      s.timer = setTimeout(() => flush().then(announce), AUTOSAVE_DELAY_MS);
    },
    [flush, show, announce, stopTimer],
  );

  // Saves what is waiting right now and resolves with the outcome, for the Save and Retry buttons.
  // A refusal is announced here as for autosave, which leaves the caller only success to report.
  const saveNow = useCallback(() => flush().then(announce), [flush, announce]);

  // Copies the server keeps in step with the Customer Database by itself (who an open quote is
  // for: the customer's name and account type, the linked contact's name, e-mail and phone, or the
  // end of a link to a contact that is gone), taken into the draft as they are now. Not an edit:
  // opening a quote sends nothing for them alone - the server rewrites the stored copies when the
  // Customer Database announces the change, and every save takes them again - and they are no
  // change of the user's to re-apply after a conflict. An action saves them first (`act`): sending
  // freezes the quote as stored, which must not be older than the page. A save that was refused is
  // tried again with them: the refusal may have been about that contact.
  const follow = useCallback(
    (patch: Partial<SalesQuoteData>) => {
      const s = session.current;
      if (s.version === null || !Object.keys(patch).length) return;
      // The link ends of a contact the user picked since the quote was stored: not taken, never kept as text.
      if (patch.customerContactId === null && s.draft.customerContactId && withoutGoneContact(s.draft, s.stored).refused) {
        dropGoneContact();
        return;
      }
      s.draft = { ...s.draft, ...patch };
      s.base = { ...s.base, ...patch };
      setDraft(s.draft);
      if (s.save.problem?.kind === "failed" && s.revision !== s.savedRevision) flush().then(announce);
    },
    [flush, announce, dropGoneContact],
  );

  // The one way the page changes what the server owns of the quote: `run` asks the endpoint for
  // it. What was typed is saved first, so the server decides on the quote the user is looking at,
  // and a save that is refused stops the action. Resolves with why the quote was not changed -
  // a sentence that finishes "QCZ… - …", the server's own when it refused - or with null when it
  // was. Typing may go on meanwhile: it is saved afterwards, on top of what the action left.
  //
  // `versioned` says that `run` sends the version it is handed, as a change of status does. Only
  // then is the answer known to be about the document this page is based on, and only then does
  // the page follow the version in it. An endpoint that takes no version (validity, owner) may
  // answer with a document a colleague has saved meanwhile: following that version would let the
  // next save from here overwrite theirs, so the page keeps its own and that save is refused.
  const act = useCallback(
    (run: QuoteAction, { versioned = false } = {}) =>
      enqueue(async (): Promise<string | null> => {
        const s = session.current;
        stopTimer();
        // Followed copies the stored quote may not hold yet go out like a change - unless a
        // conflict stops every save, which refuses the action below anyway.
        if (s.revision === s.savedRevision && s.save.problem?.kind !== "conflict" && customerCopiesUnsaved(s.draft, s.stored)) {
          s.revision += 1;
        }
        const saved = await send();
        // Being loaded again ("Load latest version"): there is no quote on the page to act on.
        if (s.version === null) return "the quote is being loaded again";
        if (saved.problem) return `not done, because your changes could not be saved first: ${saved.problem.reason}`;
        try {
          const { quote: stored } = await run(s.version);
          if (versioned) s.version = stored.dataVersion;
          adopt(stored, { refetchLists: true });
          return null;
        } catch (err) {
          const problem = quoteProblem(err);
          // The stored document is newer than this page: as after a refused save, nothing more
          // is sent from here until it is loaded again.
          if (problem.kind === "conflict") {
            queryClient.removeQueries({ queryKey: salesQuoteKeys.one(ref) });
            show({ status: s.revision === s.savedRevision ? "saved" : "unsaved", problem });
          }
          // The server judged the quote as it is stored now and said no: the status, validity or
          // owner this page shows, and what it offers, may be what was just contradicted. They are
          // read again - like the answer of an action that names no version, without touching the
          // version this page is based on. If that fails too, the page stays as it is.
          if (problem.kind === "failed") {
            await api.quotes.salesQuoteGet(ref).then(
              ({ quote: stored }) => adopt(stored, { refetchLists: true }),
              () => undefined,
            );
          }
          return problem.reason;
        }
      }),
    [ref, queryClient, enqueue, send, adopt, show, stopTimer],
  );

  // Lets go of the local draft: what was changed and not saved yet is no longer waiting, and the
  // page is without a quote it could change or save until one is loaded.
  const drop = useCallback(() => {
    const s = session.current;
    stopTimer();
    s.version = null;
    s.savedRevision = s.revision;
    s.discarding = false;
    show(SAVED);
  }, [show, stopTimer]);

  // Reads the stored quote again and drops the local draft: "Load latest version" after a
  // conflict, Retry after a failed load. With `keepChanges` what the user changed is kept aside
  // (`pending`) and can be re-applied on top of the latest version.
  const reload = useCallback(
    ({ keepChanges = false }: { keepChanges?: boolean } = {}) => {
      const s = session.current;
      if (keepChanges && s.revision !== s.savedRevision) {
        const changes = unsavedChanges(s.base, s.draft);
        pendingBase.current = s.base;
        setPending(Object.keys(changes).length ? changes : null);
      } else {
        setPending(null);
      }
      drop();
      setLoad({ status: "loading" });
      setAttempt((n) => n + 1);
    },
    [drop],
  );

  // The kept-aside changes, applied to the latest version as if typed again (they are then saved).
  // `withRules`: what the quote's own rules put with a change, as on any edit of the page - a line per
  // W/M a colleague added is charged for the cargo as it was changed here.
  const reapply = useCallback(
    (withRules: (latest: SalesQuoteData, patch: Partial<SalesQuoteData>) => Partial<SalesQuoteData>) => {
      if (pending) {
        const latest = session.current.draft;
        const { patch, both, kept, twice } = rebaseChanges(pendingBase.current, pending, latest);
        change(withRules(latest, patch));
        const list = (names: string[]) => (names.length > 5 ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more` : names.join(", "));
        const told = [
          both.length ? `Changed by both of you: ${list(both)}. Your changes were put on - check them.` : "",
          kept.length ? `Removed by you, but changed by a colleague meanwhile: ${list(kept)}. It stays as they have it - remove it again if it should go.` : "",
          twice.length ? `Added by both of you: ${list(twice)}. Both lines are there - remove one if it is the same charge.` : "",
        ].filter(Boolean);
        if (told.length) message.warning({ content: told.join(" "), duration: 10 });
      }
      setPending(null);
    },
    [pending, change, message],
  );
  const dismissPending = useCallback(() => setPending(null), []);

  // Deletes the quote (`run` asks the server). What was changed and not saved yet is held back, not
  // sent: saving into it first would be for nothing, and a save the server refuses - the quote was
  // changed elsewhere - must not keep it from being deleted. A request that is already on its way
  // still arrives first. Once it is deleted the draft is given up: nothing more is sent from this
  // page, not by the timer and not when it is left. Refused, the page goes on with everything typed
  // in it - saved as usual now - and what may be done with the quote is read again, without touching
  // the version the page is based on; the refusal is thrown.
  const remove = useCallback(
    (run: () => Promise<unknown>) => {
      const s = session.current;
      s.discarding = true;
      return enqueue(async () => {
        try {
          await run();
        } catch (err) {
          s.discarding = false;
          await api.quotes.salesQuoteGet(ref).then(
            ({ quote: stored }) => adopt(stored, { refetchLists: true }),
            () => undefined,
          );
          stopTimer();
          if (s.revision !== s.savedRevision) s.timer = setTimeout(() => flush().then(announce), AUTOSAVE_DELAY_MS);
          throw err;
        }
        drop();
      });
    },
    [ref, enqueue, adopt, drop, stopTimer, flush, announce],
  );

  useEffect(() => {
    const s = session.current;
    s.mounted = true;
    // Reload or tab close while the server does not have every change: the browser asks first...
    const warn = (e: BeforeUnloadEvent) => {
      if (s.revision !== s.savedRevision) e.preventDefault();
    };
    // ...and what is still waiting goes out; like every save, in a request that survives the page.
    // A change made while a request is running cannot follow in time - it has to name the version
    // that request may still be creating - so it has only the prompt above to protect it.
    const sendWhileClosing = () => {
      flush();
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", sendWhileClosing);
    return () => {
      s.mounted = false;
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", sendWhileClosing);
      // Autosaves only marked the lists out of date; leaving the quote reads them again.
      invalidateQuoteLists(queryClient);
      // Leaving for another page of the app: what is waiting is sent now. The page is gone by the
      // time the answer arrives, so a refusal can only be reported as a toast.
      flush().then(({ problem }) => {
        if (problem && !s.mounted) {
          message.error({ key: SAVE_TOAST_KEY, content: `${ref}: your last changes were not saved - ${problem.reason}` });
        }
      });
    };
  }, [ref, flush, message, queryClient]);

  return { draft, quote, change, follow, act, load, reload, remove, save, savedAt, syncedAt, saveNow, pending, reapply, dismissPending };
}

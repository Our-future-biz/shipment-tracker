"use client";

import { useEffect, useState } from "react";
import { Button } from "antd";
import { AppModal } from "@/components/AppModal";
import { actingCompanyStoredHere, forgetChoiceStoredHere } from "@/lib/actingCompany";
import { leaveAppTold, somethingUnsaved, stayAfterAll } from "@/lib/confirmLeave";
import { keepReturnPath } from "@/lib/auth/returnTo";
import { endedInAnotherTab, noteSessionEnded, onPageSessionChange, onPageSessionEnd, pageSessionChanged, pageTakenByAnotherUser, pageUser, sessionToken } from "@/lib/auth/pageSession";

// Long enough to read the notice, short enough that nobody works on in a page about to go.
const RELOAD_AFTER_MS = 2000;
// With unsaved changes on the page: long enough to note them down (MJ30-3005).
const RELOAD_UNSAVED_AFTER_MS = 60_000;

// Another user's session starts on their own first page, not on the one the user before left here.
const reload = (unsaved: boolean) => {
  // The notice has named the unsaved changes: the browser does not ask about them once more.
  leaveAppTold();
  if (endedInAnotherTab()) noteSessionEnded(unsaved);
  if (pageTakenByAnotherUser()) window.location.replace("/dashboard");
  else window.location.reload();
};

const leaveUnsaved = () => {
  leaveAppTold();
  // Kept already when the page's own request was refused, not when another tab found the session ended.
  keepReturnPath(window.location.pathname + window.location.search, pageUser() ?? "");
  noteSessionEnded();
  window.location.href = "/login";
};

/**
 * Loads the page again when another tab of this browser signs out, signs in (as anyone) or chooses
 * another company to work as. What this page shows and keeps would be of the session before, so it
 * is blocked with a short notice and reloaded; its requests are not sent any more meanwhile
 * (lib/auth/pageSession). The storage is looked at when another tab changes it, when the page comes
 * back from the browser's cache or into view again (it may have missed the change while away), and
 * whenever a request found the session changed. A page left by its own company switch and brought back
 * with Back is one of them: it still shows the company before.
 *
 * A session the server ended (a new password, 24 hours) on a page with unsaved changes loads nothing: the
 * page stays with what is on it, and the same user's sign-in in another tab is its session again (MJ30-2999).
 * So does one whose session another tab found ended first; a sign-out there still loads the page again.
 */
export function SessionChangedNotice() {
  const [changed, setChanged] = useState(false);
  // The change was this page's own company switch, before Back brought it here again.
  const [switchedHere, setSwitchedHere] = useState(false);
  // Something typed goes with the page: looked at as the change is found, before the notice takes the cursor out of its field.
  const [unsaved, setUnsaved] = useState(false);
  // The session ended while the page holds unsaved changes.
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    const show = () => {
      setUnsaved((was) => was || somethingUnsaved());
      setChanged(true);
    };
    const check = () => {
      if (pageSessionChanged()) show();
      // The same user signed in again in another tab: the page works on in that session.
      else if (sessionToken()) setEnded(false);
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.storageArea === localStorage) check();
    };
    const handlePageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      if (actingCompanyStoredHere() !== undefined) {
        forgetChoiceStoredHere();
        if (pageSessionChanged()) setSwitchedHere(true);
      }
      check();
      // Back at the company it shows: the page stays, and so do its unsaved changes.
      if (!pageSessionChanged()) stayAfterAll();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibility);
    const unsubscribe = onPageSessionChange(show);
    const unsubscribeEnd = onPageSessionEnd(() => setEnded(true));
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibility);
      unsubscribe();
      unsubscribeEnd();
    };
  }, []);

  useEffect(() => {
    if (!changed) return;
    const timer = window.setTimeout(() => reload(unsaved), unsaved ? RELOAD_UNSAVED_AFTER_MS : RELOAD_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [changed, unsaved]);

  if (ended && !changed) {
    return (
      <AppModal
        open
        onClose={() => undefined}
        closable={false}
        maskClosable={false}
        title="You were signed out"
        footer={
          <>
            <Button onClick={leaveUnsaved}>Leave without saving</Button>
            <Button type="primary" href="/login" target="_blank">
              Sign in in a new tab
            </Button>
          </>
        }
      >
        <p className="m-0 text-[13px] text-slate-700 leading-relaxed">
          Your sign-in is no longer valid, and this page has changes that are not saved. Sign in again as the same user in a new tab and come back
          here: the changes are still on this page, and you can save them.
        </p>
      </AppModal>
    );
  }

  return (
    <AppModal
      open={changed}
      onClose={() => reload(unsaved)}
      closable={false}
      maskClosable={false}
      size="small"
      title={switchedHere ? "You now work as another company" : "Your session changed in another tab"}
      footer={
        <Button type="primary" onClick={() => reload(unsaved)}>
          Reload now
        </Button>
      }
    >
      <p className="m-0 text-[13px] text-slate-700 leading-relaxed">
        {switchedHere
          ? "This page is of the company you worked as before you switched. It is loaded again to match the company chosen."
          : "Another tab of this browser signed in or out, or chose another company to work as. This page is loaded again to match it."}
        {unsaved && " It has changes that are not saved, and they will be lost: note them down now. It is loaded again by itself in a minute."}
      </p>
    </AppModal>
  );
}

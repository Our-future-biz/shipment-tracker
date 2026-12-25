"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { isLeavingApp, savingScreens } from "@/lib/confirmLeave";
import { sessionToken } from "@/lib/auth/pageSession";
import { SHIPMENT_WRITE_KEY } from "@/hooks/useShipments";

const SCREEN = "shipment-writes";

/** Closing or reloading the page is asked about while `unsaved` says so. Returns what takes it off again. */
export function askOnUnload(unsaved: () => boolean): () => void {
  const ask = (e: BeforeUnloadEvent) => {
    if (isLeavingApp() || !sessionToken() || !unsaved()) return;
    e.preventDefault();
    // Older browsers need a return value to show the question.
    e.returnValue = "";
  };
  window.addEventListener("beforeunload", ask);
  return () => window.removeEventListener("beforeunload", ask);
}

/**
 * For a screen that saves each field as it is left: two ways out leave no field, and what was still being
 * typed was lost without a word. Closing or reloading the page asks first; the browser's Back, which takes
 * the screen away at once, has it saved (`save`) as leaving the field would - not once the session is over.
 * A layout effect: as the screen goes, the box and its text are still there to be read.
 */
export function useKeepTyped(unsaved: () => boolean, save: () => void): void {
  const latest = useRef({ unsaved, save });
  latest.current = { unsaved, save };
  useLayoutEffect(() => {
    const stopAsking = askOnUnload(() => latest.current.unsaved());
    return () => {
      stopAsking();
      if (sessionToken() && latest.current.unsaved()) latest.current.save();
    };
  }, []);
}

/**
 * While a shipment is being saved, closing or reloading the page is asked about: a shipment's saves
 * go out one after another, and those still waiting were lost without a word - the last figures typed
 * in Container or Cargo Details (SH30-1058, SH30-1474). Another page of the app stops no save, so
 * nothing is asked there. Signing out and changing the company ask in the app's own words (savingScreens).
 * Nor is anything asked once the session is over: the saves would be refused, and the login page opens
 * by itself. Returns what takes it off again.
 */
export function askWhileSaving(queryClient: QueryClient): () => void {
  const saving = () => queryClient.isMutating({ mutationKey: SHIPMENT_WRITE_KEY }) > 0;
  const note = () => {
    if (saving()) savingScreens.add(SCREEN);
    else savingScreens.delete(SCREEN);
  };
  note();
  const unsubscribe = queryClient.getMutationCache().subscribe(note);
  const stopAsking = askOnUnload(saving);
  return () => {
    unsubscribe();
    stopAsking();
    savingScreens.delete(SCREEN);
  };
}

/** For the app's shell: every screen that saves shipments is covered at once. */
export function useAskWhileSaving(): void {
  const queryClient = useQueryClient();
  useEffect(() => askWhileSaving(queryClient), [queryClient]);
}

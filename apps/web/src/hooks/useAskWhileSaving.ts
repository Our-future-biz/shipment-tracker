"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { isLeavingApp, savingScreens, typedChecks } from "@/lib/confirmLeave";
import { sessionToken } from "@/lib/auth/pageSession";
import { MASTER_JOB_COSTS_WRITE_KEY, MASTER_JOB_WRITE_KEY } from "@/hooks/useMasterJobs";
import { SHIPMENT_COSTS_WRITE_KEY, SHIPMENT_WRITE_KEY } from "@/hooks/useShipments";

const SCREEN = "shipment-writes";
/** The saves that wait for one another, and are lost while they wait when the page is closed. */
const WAITING = [SHIPMENT_WRITE_KEY, SHIPMENT_COSTS_WRITE_KEY, MASTER_JOB_WRITE_KEY, MASTER_JOB_COSTS_WRITE_KEY];

/**
 * Closing or reloading the page is asked about while `unsaved` says so; the end of the session names it too
 * (lib/api). Returns what takes it off again.
 */
export function askOnUnload(unsaved: () => boolean): () => void {
  const ask = (e: BeforeUnloadEvent) => {
    if (isLeavingApp() || !sessionToken() || !unsaved()) return;
    e.preventDefault();
    // Older browsers need a return value to show the question.
    e.returnValue = "";
  };
  window.addEventListener("beforeunload", ask);
  typedChecks.add(unsaved);
  return () => {
    window.removeEventListener("beforeunload", ask);
    typedChecks.delete(unsaved);
  };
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
 * While a shipment (or a master job) is being saved, closing or reloading the page is asked about: a shipment's saves
 * go out one after another, and those still waiting were lost without a word - the last figures typed
 * in Container or Cargo Details (SH30-1058, SH30-1474). Another page of the app stops no save, so
 * nothing is asked there. Signing out and changing the company ask in the app's own words (savingScreens).
 * Nor is anything asked once the session is over: the saves would be refused, and the login page opens
 * by itself. Returns what takes it off again.
 */
export function askWhileSaving(queryClient: QueryClient): () => void {
  const saving = () => WAITING.some((mutationKey) => queryClient.isMutating({ mutationKey }) > 0);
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

/**
 * For a screen whose write goes out in several calls, while one is on its way: closing or reloading the page left it
 * half-written, and so did signing out and changing the company - those ask in the app's own words (savingScreens),
 * the browser asks for the others. Returns what takes it off again.
 */
export function askWhileWriting(screen: string): () => void {
  savingScreens.add(screen);
  const stopAsking = askOnUnload(() => true);
  return () => {
    stopAsking();
    savingScreens.delete(screen);
  };
}

/** askWhileWriting while `writing` is true; taken off once it is not, and when the screen goes. */
export function useAskWhileWriting(writing: boolean, screen: string): void {
  useEffect(() => (writing ? askWhileWriting(screen) : undefined), [writing, screen]);
}

/** For the app's shell: every screen that saves shipments is covered at once. */
export function useAskWhileSaving(): void {
  const queryClient = useQueryClient();
  useEffect(() => askWhileSaving(queryClient), [queryClient]);
}

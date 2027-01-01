"use client";

import { useEffect, useState } from "react";
import { followStored, isEdited, rebase, refusedMeanwhile, startFrom, type Edited } from "../_lib/meanwhile";

/**
 * The form of a dialog over a service's stored values (`stored`, which the page reads again behind it). It starts from
 * them each time the dialog opens; a later read does not touch it. Only after a save was refused over a colleague's
 * change (`refused`) are the values read since taken in, as Edit sailing does (_lib/meanwhile rebase), and `changed`
 * names the fields the colleague changed.
 *
 * `follow`: for a form that stays on the screen after its save (a service's Settings): a field nothing was typed in
 * follows the stored value, which is then what a save says it showed.
 */
export function useMeanwhileForm<F extends object>(open: boolean, stored: F, follow = false) {
  const [edited, setEdited] = useState<Edited<F>>(startFrom(stored));
  const [waiting, setWaiting] = useState(false);
  const [changed, setChanged] = useState<(keyof F)[]>([]);
  const restart = () => {
    setEdited(startFrom(stored));
    setWaiting(false);
    setChanged([]);
  };
  useEffect(() => {
    if (open) restart();
    // Only opening sets this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const storedKey = JSON.stringify(stored);
  useEffect(() => {
    if (follow && open && !waiting) setEdited((now) => followStored(now, stored));
    // Only newly read values set this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);
  useEffect(() => {
    if (!open || !waiting) return;
    const next = rebase(edited, stored);
    if (next.changed.length === 0) return;
    setEdited(next.edited);
    setChanged(next.changed);
    setWaiting(false);
    // The values read again after the refusal set this off.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey, waiting]);
  return {
    form: edited.form,
    shown: edited.shown,
    /** Something typed is not saved. */
    unsaved: isEdited(edited),
    changed,
    set: (more: Partial<F>) => setEdited((now) => ({ ...now, form: { ...now.form, ...more } })),
    restart,
    /** What was typed is stored now; `as`: how the server keeps it (a name without its spaces at the end). */
    saved: (as?: F) => {
      setEdited((now) => startFrom(as ?? now.form));
      setChanged([]);
    },
    /** A save failed with these words: when they say a colleague changed the values, those are taken in once read. */
    refused: (words: string) => {
      if (refusedMeanwhile(words)) setWaiting(true);
    },
  };
}

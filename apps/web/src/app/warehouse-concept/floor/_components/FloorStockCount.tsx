"use client";

import { FloorLink, floorGo } from "../_lib/floorNav";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeftOutlined, CameraOutlined } from "@ant-design/icons";
import { Pill } from "@/components/Pill";
import { useGateLog } from "@/hooks/useGateLog";
import { useStockCount, useStockCounts, useZones } from "@/hooks/useWarehouseRecords";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { REF } from "@/styles/ui";
import { isEditable, matchScanned, ScanBurst } from "@/app/warehouse-concept/_lib/scanner";
import { dialogOpen } from "@/app/warehouse-concept/_lib/useWedgeScanner";
import { CameraScan, cameraScanSupported } from "./CameraScan";
import { bigDefault, bigPrimary, FloorCard } from "./floorUi";
import { expectedOfScan, finishedWords, normalizeLocation, placeStart, progressWords, SCAN_TONE, scanWords, STOCK_COUNT_PLACE_MAX } from "../_lib/stockCount";
import { countScanStep, heldScanWords, nothingFocused } from "../_lib/countScan";
import { FLOOR_SIDE_BTN, FLOOR_SIDE_BTN_ON, useFloorKeyboard } from "../_lib/useFloorKeyboard";

const input = "w-full min-h-[56px] rounded-xl border border-slate-300 bg-white px-4 text-[16px] font-semibold tracking-wide text-slate-900 outline-none focus:border-indigo-500";

/** A large back link, as floor mode's sub-screens have. */
function BackTo({ href, label }: { href: string; label: string }) {
  return (
    <FloorLink href={href} className="flex h-12 w-fit items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-[14px] font-semibold !text-slate-700 hover:bg-slate-50">
      <ArrowLeftOutlined /> {label}
    </FloorLink>
  );
}

/** A label read and waiting for its place. */
type Pending = { code: string; movementId: string | null; recorded: string | null; job: string; customer: string };

// The stock count on the phone (Owl Council 2, W13): pick a zone, scan each label, confirm the place
// it stands in - or say where it really is - and finish. The count lists what is missing and what was
// found, and finishing writes the places found onto the stock lines. A count left open is picked up
// again from here, on this phone or another. While counting, the screen is its own scan box: a
// handheld scan is the next label (countScan), never a way to open the position.
export function FloorStockCount() {
  const params = useSearchParams();
  const id = params.get("count");
  const open = (countId: string | null) => floorGo(countId ? `/warehouse-concept/floor/count?count=${countId}` : "/warehouse-concept/floor/count", { replace: true });
  return id ? <Counting id={id} onLeave={() => open(null)} /> : <PickZone onOpen={open} />;
}

function PickZone({ onOpen }: { onOpen: (id: string) => void }) {
  const toast = useToast();
  const { items: zones, isLoading, isError: zonesError, retry: retryZones } = useZones();
  const { counts } = useStockCounts();
  const { start } = useStockCount(null);
  const running = counts.filter((c) => !c.finishedAt);
  const begin = async (zone: string) => {
    try {
      onOpen((await start.mutateAsync(zone)).id);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <BackTo href="/warehouse-concept/floor" label="Floor" />
      <h1 className="m-0 text-[20px] font-bold text-slate-900">Stock count</h1>
      {running.length > 0 && (
        <FloorCard title="Counts under way">
          <div className="flex flex-col gap-2">
            {running.map((c) => (
              <button key={c.id} type="button" className={bigDefault} onClick={() => onOpen(c.id)}>
                {c.zone ? `Zone ${c.zone}` : "Every location"} · {progressWords(c.summary)}
              </button>
            ))}
          </div>
        </FloorCard>
      )}
      <FloorCard title="Count a zone">
        {isLoading ? (
          <p className="m-0 text-[14px] text-slate-500">Loading the zones…</p>
        ) : zonesError ? (
          // Not "no zones": "Every location" alone would invite a count of the whole warehouse.
          <div className="flex flex-col gap-2">
            <p className="m-0 text-[14px] font-semibold text-red-600" role="alert">
              The zones could not be read.
            </p>
            <button type="button" className={bigDefault} onClick={retryZones}>
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {zones.map((z) => (
              <button key={z.id} type="button" className={bigDefault} disabled={start.isPending} onClick={() => void begin(z.code)}>
                {z.code}
                {z.name ? <span className="ml-1 font-normal text-slate-500">{z.name}</span> : null}
              </button>
            ))}
            <button type="button" className={`${bigDefault} col-span-2`} disabled={start.isPending} onClick={() => void begin("")}>
              Every location
            </button>
          </div>
        )}
        <p className="m-0 mt-3 text-[13px] text-slate-500">
          The count takes the zone&apos;s stock lines as they are recorded now. Scan every label you find there and confirm its place; what you do not find is listed as missing.
        </p>
      </FloorCard>
    </div>
  );
}

function Counting({ id, onLeave }: { id: string; onLeave: () => void }) {
  const toast = useToast();
  const { movements } = useGateLog();
  const { count, isLoading, isError, scan, finish } = useStockCount(id);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  const [place, setPlace] = useState("");
  const [camera, setCamera] = useState(false);
  const [canCamera, setCanCamera] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const codeBox = useRef<HTMLInputElement>(null);
  const [keyboard, toggleKeyboard] = useFloorKeyboard();
  const burst = useRef(new ScanBurst());
  useEffect(() => setCanCamera(cameraScanSupported()), []);

  const scanned = useMemo(() => new Set((count?.lines ?? []).flatMap((l) => (l.lineId ? [l.lineId] : []))), [count]);
  const missingNow = (count?.expected ?? []).filter((e) => !scanned.has(e.lineId));

  // A label read: what it is expected to be, then its place is asked.
  const read = useCallback(
    (raw: string) => {
      if (!count || !raw.trim()) return;
      const { value, result } = matchScanned(raw, movements);
      const movementId = result.kind === "open" ? result.movement.id : null;
      const expected = expectedOfScan(count, value || raw, movementId);
      setPending({ code: value || raw.trim(), movementId, recorded: expected?.location ?? null, job: expected?.job ?? (value || raw.trim()), customer: expected?.customer ?? "" });
      setElsewhere(!expected);
      setPlace(expected ? "" : placeStart(count.zone));
      setCode("");
    },
    [count, movements],
  );

  // A scan while no field has the focus (after a tap on a button): read as the next label, or said
  // while a label still waits for its place. The listener is the screen's; what it calls is this render's.
  const onScanKey = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    onScanKey.current = (e) => {
      const action = countScanStep(burst.current, e, { editable: isEditable(document.activeElement), dialog: dialogOpen(), pending: pending?.job ?? null });
      if (action.kind === "read") read(action.value);
      else if (action.kind === "held") toast.warning(heldScanWords(action));
    };
  });
  const counting = !!count && !count.finishedAt;
  useEffect(() => {
    if (!counting) return;
    const listener = (e: KeyboardEvent) => onScanKey.current(e);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }, [counting]);

  // The label box has the focus whenever it is shown (after a place is saved or cancelled, after the
  // Keyboard toggle), and takes it back after a tap elsewhere - unless a field or a dialog took it.
  const boxShown = counting && !pending;
  useEffect(() => {
    if (!boxShown) return;
    codeBox.current?.focus({ preventScroll: true });
    const onFocusOut = () =>
      window.setTimeout(() => {
        if (nothingFocused(document.activeElement, document.body) && !dialogOpen()) codeBox.current?.focus({ preventScroll: true });
      }, 150);
    document.addEventListener("focusout", onFocusOut);
    return () => document.removeEventListener("focusout", onFocusOut);
  }, [boxShown, keyboard]);

  const save = async (location: string) => {
    if (!pending) return;
    try {
      const after = await scan.mutateAsync({ code: pending.code, movementId: pending.movementId, location });
      const last = after.lines.at(-1);
      if (last) toast[last.state === "found" ? "success" : last.state === "unknown" ? "warning" : "info"](scanWords(last));
      setPending(null);
      setPlace("");
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  const done = async () => {
    try {
      const after = await finish.mutateAsync();
      toast.success(finishedWords(after));
      setConfirmFinish(false);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  };

  if (isLoading) return <p className="text-[14px] text-slate-500">Loading the count…</p>;
  if (isError || !count)
    return (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[14px] text-red-600" role="alert">
          The count could not be read.
        </p>
        <button type="button" className={bigDefault} onClick={onLeave}>
          Back to the zones
        </button>
      </div>
    );

  const where = count.zone ? `Zone ${count.zone}` : "Every location";

  if (count.finishedAt)
    return (
      <div className="flex flex-col gap-4">
        <BackTo href="/warehouse-concept/floor" label="Floor" />
        <h1 className="m-0 text-[20px] font-bold text-slate-900">{where}: count finished</h1>
        <FloorCard>
          <p className="m-0 text-[16px] font-semibold text-slate-800">{finishedWords(count)}</p>
        </FloorCard>
        <FloorCard title={`Missing (${count.summary.missing.length})`}>
          {count.summary.missing.length === 0 ? (
            <p className="m-0 text-[14px] text-slate-500">Every expected line was found.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {count.summary.missing.map((e) => (
                <li key={e.lineId} className="border-b border-slate-100 py-2 text-[14px] last:border-b-0">
                  <span className={`${REF} font-bold`}>{e.job}</span> · {e.customer || "—"} · {e.pieces} colli · recorded at {e.location}
                </li>
              ))}
            </ul>
          )}
        </FloorCard>
        <FloorCard title="Scanned">
          <ul className="m-0 list-none p-0">
            {count.lines.map((l) => (
              <li key={`${l.lineId ?? l.code}`} className="flex items-start gap-2 border-b border-slate-100 py-2 text-[13px] last:border-b-0">
                <Pill tone={SCAN_TONE[l.state]}>{l.state}</Pill>
                <span>{scanWords(l)}</span>
              </li>
            ))}
          </ul>
        </FloorCard>
        <button type="button" className={bigDefault} onClick={onLeave}>
          Count another zone
        </button>
      </div>
    );

  return (
    // The screen's own scan box: the Warehouse-wide listener leaves its scans to it (useWedgeScanner).
    <div data-scan-box className="flex flex-col gap-4">
      <BackTo href="/warehouse-concept/floor/count" label="Zones" />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="m-0 text-[20px] font-bold text-slate-900">{where}</h1>
        <span className="text-[14px] font-semibold text-slate-600">{progressWords(count.summary)}</span>
      </div>

      {!pending ? (
        <FloorCard title="Scan a label">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              read(code);
            }}
          >
            <input
              ref={codeBox}
              autoFocus
              aria-label="Label"
              className={`${input} min-w-0`}
              // The floor's Keyboard setting: off, the phone's on-screen keyboard stays hidden (the scanner still types).
              inputMode={keyboard ? undefined : "none"}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Scan or type the label"
              autoComplete="off"
            />
            <button type="button" className={`${FLOOR_SIDE_BTN} ${keyboard ? FLOOR_SIDE_BTN_ON : ""}`} aria-pressed={keyboard} onClick={toggleKeyboard}>
              Keyboard
            </button>
            {canCamera && (
              <button type="button" aria-label="Scan with camera" className={FLOOR_SIDE_BTN} onClick={() => setCamera(true)}>
                <CameraOutlined className="text-[20px]" />
              </button>
            )}
          </form>
        </FloorCard>
      ) : (
        <FloorCard title="Where is it?">
          <p className="m-0 text-[16px]">
            <span className={`${REF} font-bold text-indigo-600`}>{pending.job}</span>
            {pending.customer ? <span className="text-slate-600"> · {pending.customer}</span> : null}
          </p>
          {pending.recorded && !elsewhere ? (
            <div className="mt-3 flex flex-col gap-2">
              <button type="button" className={bigPrimary} disabled={scan.isPending} onClick={() => void save(pending.recorded!)}>
                It is at {pending.recorded}
              </button>
              <button type="button" className={bigDefault} disabled={scan.isPending} onClick={() => { setElsewhere(true); setPlace(placeStart(count.zone)); }}>
                It is somewhere else
              </button>
            </div>
          ) : (
            <form
              className="mt-3 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (normalizeLocation(place)) void save(place);
              }}
            >
              <p className="m-0 text-[13px] text-slate-500">
                {pending.recorded ? `Recorded at ${pending.recorded}. Scan or type the place it stands in.` : "Not expected in this zone. Scan or type the place it stands in."}
              </p>
              <input autoFocus aria-label="Place" className={input} value={place} onChange={(e) => setPlace(e.target.value.toUpperCase())} placeholder="e.g. A-04-2" autoComplete="off" maxLength={STOCK_COUNT_PLACE_MAX} />
              <button type="submit" className={bigPrimary} disabled={scan.isPending || !normalizeLocation(place)}>
                Save the place
              </button>
            </form>
          )}
          <button type="button" className={`${bigDefault} mt-2`} onClick={() => setPending(null)}>
            Cancel
          </button>
        </FloorCard>
      )}

      {count.lines.length > 0 && (
        <FloorCard title={`Scanned (${count.lines.length})`}>
          <ul className="m-0 list-none p-0">
            {[...count.lines].reverse().slice(0, 8).map((l) => (
              <li key={`${l.lineId ?? l.code}`} className="flex items-start gap-2 border-b border-slate-100 py-2 text-[13px] last:border-b-0">
                <Pill tone={SCAN_TONE[l.state]}>{l.state}</Pill>
                <span>{scanWords(l)}</span>
              </li>
            ))}
          </ul>
        </FloorCard>
      )}

      <FloorCard title={`Not found yet (${missingNow.length})`} extra={<button type="button" className="cursor-pointer border-0 bg-transparent text-[13px] font-semibold text-indigo-600" onClick={() => setShowMissing((on) => !on)}>{showMissing ? "Hide" : "Show"}</button>}>
        {showMissing ? (
          <ul className="m-0 list-none p-0">
            {missingNow.map((e) => (
              <li key={e.lineId} className="border-b border-slate-100 py-2 text-[14px] last:border-b-0">
                <span className={`${REF} font-bold`}>{e.job}</span> · {e.location} · {e.pieces} colli
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-[13px] text-slate-500">What the zone should hold and nobody has scanned yet.</p>
        )}
      </FloorCard>

      {confirmFinish ? (
        <FloorCard title="Finish the count?">
          <p className="m-0 text-[14px] text-slate-700">
            {missingNow.length === 0 ? "Every expected line is counted." : `${missingNow.length} expected ${missingNow.length === 1 ? "line is" : "lines are"} not found: listed as missing.`} The places found are written onto the stock lines.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            <button type="button" className={bigPrimary} disabled={finish.isPending} onClick={() => void done()}>
              Finish the count
            </button>
            <button type="button" className={bigDefault} onClick={() => setConfirmFinish(false)}>
              Keep counting
            </button>
          </div>
        </FloorCard>
      ) : (
        <button type="button" className={bigDefault} onClick={() => setConfirmFinish(true)}>
          Finish the count
        </button>
      )}

      <CameraScan
        open={camera}
        onClose={() => setCamera(false)}
        onScan={(raw) => {
          setCamera(false);
          read(raw);
        }}
      />
    </div>
  );
}

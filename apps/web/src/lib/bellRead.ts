import { APIError, ErrCode, api, isNotFound, type interfaces } from "@/lib/api";

// The bell asks about two dozen things of eight services. Each used to be a request of its own, some 45 a
// minute from every open page; the ones asked at the same moment now go as one (GET /bell, apps/api
// services/bell), and hooks/useBellBeat makes them ask at the same moment (Owl Council 4, step 8).

/** The parts of the bell, as the server names them (BELL_PARTS). */
export type BellPartName =
  | "shipmentMentions" | "quoteMentions" | "noticeboard" | "fxAlerts" | "warehouseAnswers" | "marginInquiries"
  | "customsOfficeAnswers" | "customsOfficeWaiting" | "documentChangeAnswers" | "documentChangeWaiting"
  | "releaseAnswers" | "releaseWaiting" | "customsVerdicts" | "trackingNotices" | "coverNotes" | "importInstructions"
  | "sellingAmounts" | "creditNotes" | "invoiceChanges" | "supplierInvoices" | "receivables" | "supplierApprovals"
  | "approvalChats" | "warehouseHandovers" | "truckingNotices" | "truckingApprovals" | "agentBookings" | "agentWork" | "sailingsToLookAt";

/** The parts asked within this long of each other go in one request. */
const GATHER_MS = 10;
/** A server without the one read (the web is deployed on its own) is asked for it again after this long. */
const ASK_AGAIN_MS = 5 * 60_000;

// The status goes with the code only as far as anyone looks: every reader of an APIError reads its code.
const STATUS: Partial<Record<string, number>> = { permission_denied: 403, not_found: 404, unauthenticated: 401, unavailable: 503 };

interface Waiting {
  part: BellPartName;
  /** The part's own endpoint */
  direct: () => Promise<unknown>;
  resolve: (data: unknown) => void;
  reject: (err: unknown) => void;
}

/** `send` asks the server for the parts; exported for its test. */
export function createBellReader(send: (parts: string[]) => Promise<interfaces.BellPart[]>, now: () => number = Date.now) {
  let waiting: Waiting[] = [];
  let notBefore = 0;

  const alone = (w: Waiting) => void w.direct().then(w.resolve, w.reject);

  async function ask() {
    const asked = waiting;
    waiting = [];
    if (now() < notBefore) return asked.forEach(alone);
    let parts: Map<string, interfaces.BellPart>;
    try {
      parts = new Map((await send([...new Set(asked.map((w) => w.part))])).map((p) => [p.part, p]));
    } catch (err) {
      if (!isNotFound(err)) return asked.forEach((w) => w.reject(err));
      notBefore = now() + ASK_AGAIN_MS;
      return asked.forEach(alone);
    }
    for (const w of asked) {
      const p = parts.get(w.part);
      // A part this server does not know yet is read from its own endpoint.
      if (!p || p.code === ErrCode.NotFound) alone(w);
      else if (p.code) w.reject(new APIError(STATUS[p.code] ?? 500, { code: p.code as ErrCode, message: p.message ?? "" }));
      else w.resolve(p.data);
    }
  }

  return <T>(part: BellPartName, direct: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (!waiting.length) setTimeout(() => void ask(), GATHER_MS);
      waiting.push({ part, direct, resolve: resolve as (data: unknown) => void, reject });
    });
}

/** Reads a part of the bell together with the others asked now; `direct` is its own endpoint, which gives the same answer. */
export const bellRead = createBellReader(async (parts) => (await api.bell.bellRead({ parts: parts.join(",") })).parts);

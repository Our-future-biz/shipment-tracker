import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

// Guards the one lock order of Trucking (services/lockOrder.ts; Test Council S13-01, S8-13) by reading the
// code: every transaction (an inTx(...) body, or a helper that is handed the transaction as `tx: Tx`), in the
// services and in the repositories, is reduced to the order in which it takes consignments and trips. Only a
// database proves that two transactions really take turns (tests/db/ftlPilotRun.db.test.ts races them); this test
// keeps a new transaction from quietly going trip-first again.
//
// It reads by name. So every helper of the services that is handed a transaction has to be in HELPERS below, with
// what it does to consignments and trips: a new helper the table does not know fails the test (Review 4, B lock
// minor 2), instead of being invisible to it.

const ROOT = join(__dirname, "..");
const DIRS = ["services", "repositories"] as const;

/** What a call does to the two row kinds the order is about. */
type Does =
  /** Takes the consignments of step 1 itself, before anything else it does */
  | "locksConsignments"
  /** Writes (so locks) a consignment row: its caller holds step 1, or it is that transaction's one consignment */
  | "writesConsignment"
  /** Writes or locks a trip row */
  | "writesTrip"
  /** Neither: legs, documents, exceptions, invoices, the ledger, events, reads */
  | "neither";

/** Every helper of the services that is handed a transaction (`tx: Tx`), by file and name. */
const HELPERS: Record<string, Does> = {
  "lockOrder.ts:lockJob": "locksConsignments",
  "lockOrder.ts:lockTripCargo": "locksConsignments",
  "consignment.service.ts:lockJob": "locksConsignments",
  "consignment.service.ts:lockWithLtlTrips": "locksConsignments",
  "consignment.service.ts:stampInTx": "locksConsignments",
  "consignment.service.ts:cancelInTx": "locksConsignments",
  "publicOrder.service.ts:recordAnswer": "locksConsignments",
  "consignment.service.ts:addNotice": "writesConsignment",
  "consignment.service.ts:movePromiseInTx": "writesConsignment",
  "consignment.service.ts:settleBilling": "writesConsignment",
  "consignment.service.ts:unsettleBilling": "writesConsignment",
  "consignment.service.ts:settleJobDelivery": "writesConsignment",
  "consignment.service.ts:podReplaced": "writesConsignment",
  // Review 4, M1: called by the three POD uploads (link, portal, user), each after lockJob.
  "consignment.service.ts:podFileArrived": "writesConsignment",
  "consignment.service.ts:checkReplacedPodInTx": "writesConsignment",
  "consignment.service.ts:writePodCheck": "writesConsignment",
  // Its consignment first, then that consignment's trip.
  "consignment.service.ts:orderChangedInTx": "writesConsignment",
  "internalBilling.service.ts:chargeDelivered": "writesConsignment",
  "internalBilling.service.ts:reverseDelivered": "writesConsignment",
  "internalBilling.service.ts:chargeException": "writesConsignment",
  "ltlTrips.ts:refreshStatuses": "writesConsignment",
  "ltlTrips.ts:settle": "writesTrip",
  "consignment.service.ts:costsAfterFlip": "writesTrip",
  "consignment.service.ts:ltlStatusAfter": "neither",
  "consignment.service.ts:markDeliveryLeg": "neither",
  "exception.service.ts:insertInTx": "neither",
  "exception.service.ts:recordNoShowInTx": "neither",
  "haulierInvoice.service.ts:assertCreditRoom": "neither",
  "haulierInvoice.service.ts:assertFree": "neither",
  "haulierInvoice.service.ts:event": "neither",
  "haulierInvoice.service.ts:notePaid": "neither",
  "haulierInvoice.service.ts:writeCredit": "neither",
  "haulierInvoice.service.ts:writeReal": "neither",
  "internalBilling.service.ts:lineOwed": "neither",
  "internalBilling.service.ts:sendLine": "neither",
  "ltl.service.ts:putOn": "neither",
  "ltl.service.ts:legEvents": "neither",
  "portalUser.service.ts:link": "neither",
  "portalUser.service.ts:log": "neither",
  "truckingDocument.service.ts:assertNoPod": "neither",
  "truckingDocument.service.ts:insertDocument": "neither",
};

/** The repositories' own calls that lock or write the two row kinds. */
const REPOSITORY_CALLS: Record<string, Does> = {
  forShipmentLocked: "locksConsignments",
  ltlForShipmentLocked: "locksConsignments",
  lockInOrder: "locksConsignments",
  lockContacts: "locksConsignments",
  // The rename's own id-ordered pass over a customer's consignments, then over the trips it is the haulier of.
  renameConsignmentCustomer: "locksConsignments",
  renameTripHaulier: "writesTrip",
  "consignmentRepository.update": "writesConsignment",
  "consignmentRepository.addNotice": "writesConsignment",
  "consignmentRepository.removeNotices": "writesConsignment",
  clearConsignment: "writesConsignment",
  "tripRepository.update": "writesTrip",
  "tripRepository.lock": "writesTrip",
  "tripRepository.renewLink": "writesTrip",
  "tripRepository.extendLink": "writesTrip",
  "tripRepository.revokeLinks": "writesTrip",
  clearTrip: "writesTrip",
};

const namesThat = (does: Does): string[] => [
  ...Object.entries(HELPERS)
    .filter(([, d]) => d === does)
    .map(([key]) => key.split(":")[1]!),
  ...Object.entries(REPOSITORY_CALLS)
    .filter(([, d]) => d === does)
    .map(([name]) => name.replace(".", "\\.")),
];
const calls = (names: string[]) => new RegExp(`\\b(${[...new Set(names)].join("|")})\\(`, "g");

const CONSIGNMENT_LOCK = calls(namesThat("locksConsignments"));
const CONSIGNMENT_WRITE = calls(namesThat("writesConsignment"));
const TRIP_WRITE = calls(namesThat("writesTrip"));
/** Writes the consignments of every job on an LTL trip: needs the trip's cargo locked in one pass before. */
const MANY_JOBS_WRITE = /\b(ltlTrips\.settle|ltlTrips\.refreshStatuses)\(/g;
const CARGO_LOCK = /\b(lockInOrder|lockTripCargo|lockWithLtlTrips|ltlForShipmentLocked)\(/g;
/**
 * A call that leaves Trucking's own database: another service, e-mail, and the helpers that call one - rating
 * asks Holidays, the Customer Database and the ČNB rate (Review 4, B lock minor 1).
 */
const OUTSIDE_CALL =
  /\b(serviceActor|sendMail|userName|haulierNames|customerNames|jobDepartments|czHolidays|eurRate|currentName|rateService\.\w+|internalBillingService\.price|this\.price|claimsFor|shipments\.\w+|invoicing\.\w+|customers\.\w+|auth\.\w+|quotes\.\w+|holidays\.\w+|warehouse\.\w+)\(/g;

/**
 * Helpers that are handed a transaction whose caller already holds the locks, each with why. The callers are
 * transactions themselves, so they are checked by this same test.
 */
const UNDER_CALLERS_LOCKS: Record<string, string> = {
  "ltlTrips.ts:settle": "settles a trip its caller locked with lockTripCargo (rule 2 below checks every caller)",
  "ltlTrips.ts:refreshStatuses": "writes consignments its caller locked with lockTripCargo / lockInOrder (rule 2 below checks every caller)",
  "consignment.service.ts:costsAfterFlip": "runs after lockWithLtlTrips in applyDepartment and in update (both checked): the trips it locks again are already held",
};

/**
 * Transactions that write ONE consignment by its guarded UPDATE, then that consignment's own trip, and then the
 * same consignment again (a notice): one row is in id order by itself (services/lockOrder.ts, step 1). Anything
 * else that writes a consignment after a trip has to hold the job first.
 */
const ONE_CONSIGNMENT_THEN_ITS_TRIP: Record<string, string> = {
  "consignment.service.ts:update": "Edit: the consignment, its trip's date and link; a department flip of an LTL one takes lockWithLtlTrips first",
  "consignment.service.ts:returnToSender": "the consignment, its trip's 'send again', its own notice",
  "consignment.service.ts:undoReturn": "the consignment, its trip's 'send again', its own notice off",
  "consignment.service.ts:orderChangedInTx": "the consignment its caller just wrote, then its trip",
  "avizace.service.ts:save": "the consignment's avizace, then orderChangedInTx on the same consignment",
};

/**
 * Calls outside Trucking that are made under a lock today, each with why it is left. A new one fails the test:
 * read what is needed before the transaction.
 */
const OUTSIDE_CALLS_KEPT: Record<string, string> = {
  "consignment.service.ts:applyDepartment:serviceActor": "a fallback only: the identity is read before the transaction whenever the side flips",
  "ltl.service.ts:handleGateStamped:serviceActor": "cached after the first call per company; LTL only",
  "consignment.service.ts:writePodCheck:internalBillingService.price":
    "a fallback only: the price comes with the check, worked out before the transaction (withInternalPrice); only a check sent with a POD replacement - an API-only path - prices here",
};

interface Segment {
  dir: string;
  file: string;
  name: string;
  /** A helper handed the transaction (not an inTx body) */
  helper: boolean;
  text: string;
}

function segmentsOf(dir: string, file: string): Segment[] {
  const source = ts.createSourceFile(file, readFileSync(join(ROOT, dir, file), "utf8"), ts.ScriptTarget.Latest, true);
  const out: Segment[] = [];
  const nameOf = (node: ts.Node): string => {
    for (let n: ts.Node | undefined = node; n; n = n.parent) {
      if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name) return n.name.getText(source);
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) return n.name.text;
    }
    return "(top level)";
  };
  // Comments are not code: a comment that names lockJob must not count as taking it.
  const code = (node: ts.Node) => node.getText(source).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const takesTx = (p: ts.ParameterDeclaration) => p.name.getText(source) === "tx" && /^Tx\b/.test(p.type?.getText(source) ?? "");
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "inTx" && node.arguments[0]) {
      out.push({ dir, file, name: nameOf(node), helper: false, text: code(node.arguments[0]) });
    } else if ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.body && node.parameters.some(takesTx)) {
      out.push({ dir, file, name: nameOf(node), helper: true, text: code(node.body) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

const first = (text: string, re: RegExp): number => {
  re.lastIndex = 0;
  return re.exec(text)?.index ?? -1;
};
/** Every place the pattern matches, not only the first. */
const every = (text: string, re: RegExp): number[] => {
  const at: number[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) at.push(m.index);
  return at;
};

const filesOf = (dir: string) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".ts"));
const all = (): Segment[] => DIRS.flatMap((dir) => filesOf(dir).flatMap((file) => segmentsOf(dir, file)));
const keyOf = (s: Segment) => `${s.file}:${s.name}`;

describe("the one lock order of Trucking (Test Council S13-01, S8-13)", () => {
  const segments = all();
  const services = segments.filter((s) => s.dir === "services");
  // The transactions the order is about: every one in the services, and the repositories' own (an inTx body there).
  const read = segments.filter((s) => s.dir === "services" || !s.helper);

  it("finds the transactions it is meant to read", () => {
    // If the code stops using inTx / `tx: Tx` this test would pass by reading nothing.
    expect(services.length).toBeGreaterThan(60);
    // The last five came with fix step 3's other parts (A: undoReturn, changeHaulierExtra, podReplaced; C: orderChangedInTx,
    // the retention run clearPersonalData): read like every other.
    for (const name of ["confirm", "cancel", "update", "send", "setCharges", "settle", "propose", "recordAnswer", "stampInTx", "cancelInTx", "undoReturn", "settleExtra", "podReplaced", "orderChangedInTx", "clearPersonalData"]) {
      expect(services.some((s) => s.name === name), name).toBe(true);
    }
    // A repository's own transaction is read too (Review 4, B lock minor 2).
    expect(read.some((s) => s.dir === "repositories" && s.file === "customerLinks.repository.ts" && s.name === "renameCustomer")).toBe(true);
  });

  it("knows every helper of the services that is handed a transaction: a new one has to say what it locks", () => {
    const helpers = [...new Set(services.filter((s) => s.helper).map(keyOf))].sort();
    expect(
      helpers.filter((k) => !HELPERS[k]),
      "add these to HELPERS in this test with what they do to consignments and trips",
    ).toEqual([]);
    expect(
      Object.keys(HELPERS).filter((k) => !helpers.includes(k)),
      "these helpers are gone or renamed: take them out of HELPERS",
    ).toEqual([]);
  });

  it("rule 1: no transaction writes a trip before it holds the consignments it goes on to write", () => {
    const broken = read
      .filter((s) => !UNDER_CALLERS_LOCKS[keyOf(s)])
      .filter((s) => {
        const trip = first(s.text, TRIP_WRITE);
        if (trip < 0) return false;
        const locks = every(s.text, CONSIGNMENT_LOCK);
        const writes = every(s.text, CONSIGNMENT_WRITE);
        // Every consignment it touches, anywhere in the transaction - not only the first one.
        const after = [...locks, ...writes].filter((i) => i > trip);
        const before = [...locks, ...writes].filter((i) => i < trip);
        if (!after.length && !before.length) return false;
        // Step 1 taken before the first trip write: whatever follows is already held.
        if (locks.some((i) => i < trip)) return false;
        // No step-1 lock: only "its one consignment, then its trip" - by name, and the consignment written first.
        if (ONE_CONSIGNMENT_THEN_ITS_TRIP[keyOf(s)] && writes.some((i) => i < trip)) return false;
        return after.length > 0 || before.length > 0;
      })
      .map((s) => `${s.dir}/${s.file}: ${s.name}`);
    expect(broken, "these write a trip and a consignment without lockJob / lockTripCargo before the trip (services/lockOrder.ts)").toEqual([]);
  });

  it("rule 2: a transaction that settles an LTL trip (consignments of several jobs) locks the trip's cargo in one pass first", () => {
    const broken = read
      .filter((s) => !UNDER_CALLERS_LOCKS[keyOf(s)])
      .filter((s) => {
        const many = first(s.text, MANY_JOBS_WRITE);
        if (many < 0) return false;
        const cargo = first(s.text, CARGO_LOCK);
        return cargo < 0 || cargo > many;
      })
      .map((s) => `${s.file}: ${s.name}`);
    expect(broken, "these settle an LTL trip without lockTripCargo / lockInOrder before it (services/lockOrder.ts)").toEqual([]);
  });

  it("rule 3: the full-truck paths the screens use take the job before the trip", () => {
    // The pairs that deadlocked (S13-01): the haulier's Confirm on its link against these.
    const jobFirst: [string, string][] = [
      ["transportOrder.service.ts", "confirm"],
      ["transportOrder.service.ts", "send"],
      ["trip.service.ts", "cancel"],
      ["trip.service.ts", "update"],
      ["trip.service.ts", "setCharges"],
      ["trip.service.ts", "createFtl"],
      ["exception.service.ts", "settle"],
      ["exception.service.ts", "settleExtra"],
      ["truckingDocument.service.ts", "replacePod"],
      ["publicOrder.service.ts", "recordAnswer"],
    ];
    for (const [file, name] of jobFirst) {
      const found = services.filter((s) => s.file === file && s.name === name);
      expect(found.length, `${file}: ${name}`).toBeGreaterThan(0);
      for (const s of found) {
        const trip = first(s.text, TRIP_WRITE);
        if (trip < 0) continue;
        const job = first(s.text, /\blockJob\(/g);
        expect(job >= 0 && job < trip, `${file}: ${name} takes lockJob before its trip`).toBe(true);
      }
    }
  });

  it("rule 4: no new call to another service is made once a transaction holds a consignment or a trip", () => {
    const found = new Set<string>();
    for (const s of read) {
      const held = [first(s.text, CONSIGNMENT_LOCK), first(s.text, CONSIGNMENT_WRITE), first(s.text, TRIP_WRITE)].filter((i) => i >= 0);
      // A helper that runs under its caller's locks holds them from its first line.
      const under = !!UNDER_CALLERS_LOCKS[keyOf(s)] || (s.helper && HELPERS[keyOf(s)] === "writesConsignment");
      if (!held.length && !under) continue;
      const from = under ? -1 : Math.min(...held);
      OUTSIDE_CALL.lastIndex = 0;
      for (let m = OUTSIDE_CALL.exec(s.text); m; m = OUTSIDE_CALL.exec(s.text)) if (m.index > from) found.add(`${keyOf(s)}:${m[1]}`);
    }
    const fresh = [...found].filter((k) => !OUTSIDE_CALLS_KEPT[k]).sort();
    expect(fresh, "read these before the transaction: no call leaves Trucking while its locks are held (services/lockOrder.ts)").toEqual([]);
    // The kept list does not outlive the code it excuses.
    expect(Object.keys(OUTSIDE_CALLS_KEPT).filter((k) => !found.has(k))).toEqual([]);
  });

  it("rule 6: the haulier's invoice lock (step 0) is taken before the consignments and the trip, and by every change of what its invoice is matched against", () => {
    const HAULIER_LOCK = /\bhaulierInvoiceRepository\.lockHaulier\(/g;
    const late = read
      .filter((s) => {
        const lock = first(s.text, HAULIER_LOCK);
        if (lock < 0) return false;
        return [first(s.text, CONSIGNMENT_LOCK), first(s.text, CONSIGNMENT_WRITE), first(s.text, TRIP_WRITE)].some((i) => i >= 0 && i < lock);
      })
      .map((s) => `${s.dir}/${s.file}: ${s.name}`);
    expect(late, "these take the haulier's invoice lock after a consignment or a trip (services/lockOrder.ts, step 0)").toEqual([]);
    // A trip's price, its charges and extras, a partner's price and a claim's credit are what the haulier's invoice is
    // matched against: each change checks the invoice again under the lock an invoice's save and approval take, and an
    // invoice entered or approved after the check before the transaction is seen (Test Council review 26, B2).
    const changes: [string, string][] = [
      ["trip.service.ts", "setCharges"],
      ["exception.service.ts", "settle"],
      ["exception.service.ts", "settleExtra"],
      ["ltl.service.ts", "reprice"],
      ["ltl.service.ts", "legPartner"],
    ];
    for (const [file, name] of changes) {
      const found = services.filter((s) => s.file === file && s.name === name && !s.helper);
      expect(found.length, `${file}: ${name}`).toBeGreaterThan(0);
      expect(
        found.some((s) => first(s.text, HAULIER_LOCK) >= 0 && first(s.text, /\btargetUses\(|\bapprovedUse\(|\bassertNot\w+\(/g) > first(s.text, HAULIER_LOCK)),
        `${file}: ${name} takes the haulier's invoice lock and reads the invoice again under it`,
      ).toBe(true);
    }
  });

  it("rule 5: a transaction over consignments or trips runs under inTx, never on a bare db.transaction", () => {
    // inTx answers a deadlock plainly (db/db.ts) and is what this test reads; a bare transaction is neither.
    const bare = DIRS.flatMap((dir) =>
      filesOf(dir)
        .filter((file) => {
          const text = readFileSync(join(ROOT, dir, file), "utf8");
          return /\bdb\.transaction\(/.test(text) && /truckingConsignmentTable|truckingTripTable|truckingLegTable/.test(text);
        })
        .map((file) => `${dir}/${file}`),
    );
    expect(bare).toEqual([]);
  });
});

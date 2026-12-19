// Ready for the go (Owl Council 3, step 8 · step 1 · the "Ready or not" card): what must be true before a company
// starts working in Trucking, read from what is set up, so nobody goes live on a list kept in their head. Each item says
// what is done, what is not, and where to do it. "todo" holds the go; "warn" is to look at. Pure.

export type GoState = "ok" | "warn" | "todo";

export interface GoItem {
  key: string;
  title: string;
  state: GoState;
  detail: string;
  /** What is not ready, one line each (at most MAX_LINES) */
  lines: string[];
  /** Where to do it in the app; null when it is outside the app */
  href: string | null;
}

export interface GoChecklist {
  /** Nothing left "todo" */
  ready: boolean;
  items: GoItem[];
}

export interface GoFacts {
  today: string;
  /** The customers' own FTL sell lists, and whether each has a version binding today */
  contractLists: { name: string; binding: boolean }[];
  /** A Standard FTL sell list binding on the day */
  standardSell: boolean;
  /** Haulier FTL buy lists binding on the day */
  buyLists: number;
  activeServiceLevels: number;
  settings: { savedAt: string | null; savedBy: string | null };
  carrierConditions: boolean;
  adrAdviser: boolean;
  /** Live dangerous-goods consignments not picked up yet, earliest pick-up first */
  adrWaiting: { ref: string; pickupDate: string }[];
  emailConfigured: boolean;
  /** Some binding list prices fuel by the index; whether the day's month has one */
  fuelByIndex: boolean;
  fuelIndexSet: boolean;
  /** Binding sell lists that charge an Insurance surcharge */
  insuranceLists: string[];
}

export const MAX_LINES = 10;
const czDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
const cut = (lines: string[]) => (lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `… and ${lines.length - MAX_LINES} more`] : lines);
const item = (key: string, title: string, state: GoState, detail: string, href: string | null, lines: string[] = []): GoItem => ({ key, title, state, detail, lines: cut(lines), href });

const SETTINGS = "/trucking/settings";
/** A tab of the Trucking page (web trucking/_lib/tabs.ts): the tabs are /trucking?tab=…, not pages of their own. */
const TARIFFS = "/trucking?tab=tariffs";

export function goChecklist(f: GoFacts): GoChecklist {
  const items: GoItem[] = [];
  const month = `${f.today.slice(5, 7)}/${f.today.slice(0, 4)}`;

  const agreed = f.contractLists.filter((c) => c.binding);
  const notAgreed = f.contractLists.filter((c) => !c.binding).map((c) => `${c.name}: no version valid today`);
  // The go waits for at least one customer on prices agreed with it; the others are priced from the Standard
  // list while one is valid, else by hand.
  const othersPriced = f.standardSell ? "customers are priced from the Standard list" : "with no Standard list valid either, every customer is priced by hand (Agreed price)";
  items.push(
    item(
      "customers",
      "Customers' prices agreed",
      agreed.length ? "ok" : "todo",
      agreed.length ? `${agreed.length} of ${f.contractLists.length} customer FTL price lists valid today.` : `No customer has an FTL price list of its own valid today: ${othersPriced}.`,
      TARIFFS,
      notAgreed,
    ),
  );

  items.push(
    f.standardSell
      ? item("standard", "Standard FTL sell prices", "ok", "A Standard FTL sell list is valid today.", TARIFFS)
      : item("standard", "Standard FTL sell prices", "warn", "No Standard FTL sell list valid today: a customer without its own list is priced by hand (Agreed price).", TARIFFS),
  );

  items.push(
    f.buyLists
      ? item("buy", "Haulier FTL buy prices", "ok", `${f.buyLists} haulier FTL buy lists valid today.`, TARIFFS)
      : item("buy", "Haulier FTL buy prices", "warn", "No haulier FTL buy list valid today: every trip is priced by hand.", TARIFFS),
  );

  items.push(
    f.activeServiceLevels
      ? item("levels", "Service levels offered", "ok", `${f.activeServiceLevels} offered.`, SETTINGS)
      : item("levels", "Service levels offered", "todo", "No service level is offered: nothing can be booked.", SETTINGS),
  );

  items.push(
    f.settings.savedAt
      ? item("settings", "Settings confirmed", "ok", `Saved${f.settings.savedBy ? ` by ${f.settings.savedBy}` : ""} on ${czDay(f.settings.savedAt.slice(0, 10))}.`, SETTINGS)
      : item(
          "settings",
          "Settings confirmed",
          "todo",
          "Nothing saved yet: the head of road confirms the defaults (margin floor 8 % / 300 CZK; 1,750 kg per LDM, 250 kg per m³, 400 kg per pallet place) and saves them.",
          SETTINGS,
        ),
  );

  items.push(
    f.carrierConditions
      ? item("conditions", "Our carrier conditions", "ok", "Set: the haulier accepts them at Confirm.", SETTINGS)
      : item("conditions", "Our carrier conditions", "todo", "Not set: the lawyer's one-page carrier conditions go in Settings, accepted by the haulier at Confirm (D27).", SETTINGS),
  );

  items.push(
    f.adrAdviser
      ? item("adr", "ADR safety adviser", "ok", "Named: ADR orders can go out with the ADR document.", SETTINGS)
      : f.adrWaiting.length
        ? item(
            "adr",
            "ADR safety adviser",
            "todo",
            `Not named, and ${f.adrWaiting.length === 1 ? "1 consignment with dangerous goods waits" : `${f.adrWaiting.length} consignments with dangerous goods wait`} for pick-up: no ADR order can be sent until the adviser is named.`,
            SETTINGS,
            f.adrWaiting.map((c) => `${c.ref}: pick-up ${czDay(c.pickupDate)}`),
          )
        : item("adr", "ADR safety adviser", "warn", "Not named: no ADR order can be sent. Fine while no dangerous goods are carried (D28).", SETTINGS),
  );

  items.push(
    f.emailConfigured
      ? item("email", "Orders by e-mail", "ok", "The app e-mails the transport orders.", null)
      : item("email", "Orders by e-mail", "warn", "The app cannot e-mail: an order sent is only recorded, and the dispatcher sends the link to the haulier.", null),
  );

  if (f.fuelByIndex) {
    items.push(
      f.fuelIndexSet
        ? item("fuel", "Fuel index", "ok", `Set for ${month}.`, SETTINGS)
        : item("fuel", "Fuel index", "todo", `A price list charges fuel by the index, and none is set for ${month}.`, SETTINGS),
    );
  }

  items.push(
    f.insuranceLists.length
      ? item("insurance", "No Insurance line", "warn", "These sell lists charge Insurance: off until we hold a cargo policy with declarations (D25).", TARIFFS, f.insuranceLists)
      : item("insurance", "No Insurance line", "ok", "No sell list charges Insurance (D25).", null),
  );

  return { ready: !items.some((i) => i.state === "todo"), items };
}

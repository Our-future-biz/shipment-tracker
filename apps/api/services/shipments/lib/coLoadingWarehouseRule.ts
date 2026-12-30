// What Co-Loading asks of the warehouse before it rolls a house, takes it off a sailing, or says
// "the rest was loaded" (Test Council S5-05, S5-06). One side copied a fact once, and when the other
// changed later nobody was told: a house rolled after it was stuffed still left in the old box, and
// a house the warehouse kept behind was confirmed Loaded and given the departure. The seam stays
// read-only: Co-Loading reads the warehouse's state of each shipment and refuses or warns; it writes
// nothing there. Pure.

/** What the warehouse says of one shipment's cargo, as far as these rules read it. */
export interface WarehouseFact {
  shipmentId: string;
  /** The warehouse position's reference (WCZ…). */
  ref: string;
  /** The export container at the hub it is planned or stuffed in, while that container has not gone out. */
  box: { number: string; stuffed: boolean } | null;
  /** Export cargo that is at the hub and has not left it. */
  stillAtHub: boolean;
}

type House = { id: string; jobNumber: string };

const list = (houses: readonly House[]) => houses.map((h) => h.jobNumber).join(", ");
const boxesOf = (houses: readonly House[], facts: ReadonlyMap<string, WarehouseFact>) => [...new Set(houses.map((h) => facts.get(h.id)?.box?.number ?? "").filter(Boolean))].join(", ");

/**
 * Why these houses cannot be rolled, taken off the sailing or marked Short-shipped now, or null: one
 * stuffed in a box at the hub that has not gone out would leave in that box all the same (S5-05).
 * So would one linked as Short-shipped to a sailing that has left. `doing`: "moved", "removed", "marked" or "linked", for the words.
 */
export function stuffedRefusal(houses: readonly House[], facts: ReadonlyMap<string, WarehouseFact>, doing: "moved" | "removed" | "marked" | "linked"): string | null {
  const stuffed = houses.filter((h) => facts.get(h.id)?.box?.stuffed);
  if (stuffed.length === 0) return null;
  const one = stuffed.length === 1;
  return `${list(stuffed)} ${one ? "is" : "are"} stuffed in container ${boxesOf(stuffed, facts)} at the warehouse: ${one ? "it" : "they"} would leave in that box all the same. Nothing was ${doing}: ask the warehouse to take ${one ? "it" : "them"} out of the container first (a manager voids its close), then do it again.`;
}

/**
 * The note for houses only planned into a box (not stuffed yet): the roll goes through, and the
 * person is told to have them taken off the stuffing plan - the warehouse's close and gate-out
 * also name a house that is no longer on the box's sailing (S5-05, the checker's planned case).
 */
export function plannedNote(houses: readonly House[], facts: ReadonlyMap<string, WarehouseFact>): string | null {
  const planned = houses.filter((h) => {
    const box = facts.get(h.id)?.box;
    return !!box && !box.stuffed;
  });
  if (planned.length === 0) return null;
  const one = planned.length === 1;
  return `${list(planned)} ${one ? "is" : "are"} still on the stuffing plan of container ${boxesOf(planned, facts)} at the warehouse: tell the warehouse to take ${one ? "it" : "them"} off the plan, or the crew stuffs ${one ? "it" : "them"} from it.`;
}

/**
 * Why cargo is not said to be loaded, or null (S5-06): a shipment whose cargo the warehouse still has
 * at the hub did not sail. Asked of "Departed - the rest was loaded" for the shipments nobody marked
 * yet (`doing` "set"), of a Loaded mark given by hand for the shipments it names (`doing` "marked";
 * Review 5, M2: ticking every house and marking it Loaded went round the first check), of a Loaded
 * link to a sailing that has left (`doing` "linked") and of the Master Job's houses on no sailing
 * that Departed's dialog says sailed in this box (`doing` "said"): each would get the box's
 * departure. Marked Short-shipped (or rolled), the Departed step then asks to take it off the Master
 * Job, so the box's departure never reaches it. The warehouse may simply not have stamped the box's
 * gate-out yet: the words say that way out too.
 */
export function keptBehindRefusal(houses: readonly House[], facts: ReadonlyMap<string, WarehouseFact>, doing: "set" | "marked" | "linked" | "said" = "set"): string | null {
  const behind = houses.filter((h) => facts.get(h.id)?.stillAtHub);
  if (behind.length === 0) return null;
  const one = behind.length === 1;
  const it = one ? "it" : "them";
  const named = behind.map((h) => `${h.jobNumber} (${facts.get(h.id)!.ref})`).join(", ");
  // One stuffed in a box is not marked Short-shipped nor rolled before it is taken out (stuffedRefusal).
  const stuffed = behind.filter((h) => facts.get(h.id)?.box?.stuffed);
  const wayOut =
    doing === "linked" ? `link ${it} Short-shipped, or to the next sailing` : doing === "said" ? `take ${it} off the Master Job instead of saying ${one ? "it" : "they"} sailed in this box` : `${stuffed.length > 0 ? `have the warehouse take ${stuffed.length === behind.length ? it : list(stuffed)} out of container ${boxesOf(stuffed, facts)}, then ` : ""}mark ${it} Short-shipped or roll ${it} to the next sailing`;
  const then = doing === "set" || doing === "said" ? "then set the sailing to Departed" : `then ${doing === "linked" ? "link" : "mark"} ${it} again`;
  return `${named} ${one ? "is" : "are"} still in the warehouse: ${one ? "it was" : "they were"} not loaded in the box. Nothing was ${doing === "said" ? "set" : doing}: ${wayOut} - or, if ${one ? "it" : "they"} did leave in the box, have the warehouse stamp the box's gate-out - ${then}.`;
}

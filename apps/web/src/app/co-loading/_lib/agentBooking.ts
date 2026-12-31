import type { interfaces } from "@/lib/api/client";
import { formatDayWords } from "@/lib/date";
import { fmtMoney } from "@/lib/money";
import { chargeNote, chargeText, pickedProblem } from "./agentMoney";
import { usedWith, wholePct, type BoxMeter, type MeterKind } from "./boxUtilization";

// The handling agent's booking form (the server checks the same: shipments lib/coLoadingBooking). Pure.

type AgentBooking = interfaces.AgentBooking;
export type BookingKind = AgentBooking["kind"];
/** Said beside a routed booking to whoever is no manager; the server refuses it too. */
export const MANAGER_ACCEPTS_ROUTED = "Routed cargo is accepted by a manager: it makes the agent the customer and brings the agent's amounts.";

export const BOOKING_KIND_LABEL: Record<BookingKind, string> = { nominated: "Nominated", routed: "Routed" };
export const CHARGE_LABEL: Record<interfaces.AgentCharge["type"], string> = { revenue: "Revenue", collectable: "Collectable" };
export const CHARGES_MAX = 10;

export interface ChargeForm {
  /** Its row's key in the form. */
  key: number;
  type: interfaces.AgentCharge["type"];
  /** The charge picked from the list; "" while none is, and on one from before there was a list. */
  code: string;
  /** Its note; the whole text of one from before there was a list. */
  what: string;
  /** From before there was a list: its text stands without a pick. */
  worded?: boolean;
  amount: number | null;
  currency: string;
}

export interface BookingForm {
  kind: BookingKind;
  shipmentId: string | null;
  shipper: string;
  consignee: string;
  reference: string;
  cargoDescription: string;
  colli: number | null;
  weightKg: number | null;
  volumeCbm: number | null;
  /** null until it is said: a booking is not sent without it. */
  dangerous: boolean | null;
  adrUn: string;
  adrClass: string;
  adrProperName: string;
  /** "" until it is picked. */
  adrPackingGroup: string;
  charges: ChargeForm[];
  packages: PackageForm[];
  incoterm: string;
  readyOn: string | null;
  shipperContact: string;
  notifyParty: string;
  orderNumbers: string;
  remark: string;
}

export interface PackageForm {
  /** Its row's key in the form. */
  key: number;
  pieces: number | null;
  packageType: string;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  notStackable: boolean;
}
export const PACKAGES_MAX = 30;
export const emptyPackage = (key: number): PackageForm => ({ key, pieces: null, packageType: "", lengthCm: null, widthCm: null, heightCm: null, notStackable: false });
const NOTHING_MORE = { packages: [] as PackageForm[], incoterm: "", readyOn: null as string | null, shipperContact: "", notifyParty: "", orderNumbers: "", remark: "" };

const sized = (p: Pick<PackageForm, "lengthCm" | "widthCm" | "heightCm">) => p.lengthCm !== null && p.widthCm !== null && p.heightCm !== null;
/** The form with these packages: they give its colli, and with all their sizes known its volume, as the server works it out. */
export function withPackages(form: BookingForm, packages: PackageForm[]): BookingForm {
  if (packages.length === 0) return { ...form, packages };
  const volume = packages.every(sized) ? packages.reduce((n, p) => n + (p.pieces ?? 0) * ((p.lengthCm! * p.widthCm! * p.heightCm!) / 1_000_000), 0) : null;
  return { ...form, packages, colli: packages.reduce((n, p) => n + (p.pieces ?? 0), 0) || null, volumeCbm: volume === null ? form.volumeCbm : Math.round(volume * 1000) / 1000 || null };
}
/** The volume is worked out from the packages, not typed. */
export const volumeFromPackages = (form: Pick<BookingForm, "packages">): boolean => form.packages.length > 0 && form.packages.every(sized);

/** "10 × Pallet(s) 120 × 80 × 100 cm, not stackable". */
export const packageWords = (p: interfaces.AgentPackage): string =>
  [`${p.pieces} × ${p.packageType || "pieces"}${sized(p) ? ` ${p.lengthCm} × ${p.widthCm} × ${p.heightCm} cm` : ""}`, p.notStackable && "not stackable"].filter(Boolean).join(", ");

/** What else the agent said of a booking, line by line. */
export function moreLines(more: interfaces.AgentBookingMore | null | undefined): [string, string][] {
  if (!more) return [];
  const lines: [string, string][] = [
    ["Packages", more.packages.map(packageWords).join("; ")],
    ["Incoterm", more.incoterm],
    ["Cargo ready", more.readyOn ? formatDayWords(more.readyOn) : ""],
    ["Shipper's contact", more.shipperContact],
    ["Notify party", more.notifyParty],
    ["Order numbers", more.orderNumbers],
    ["Remark", more.remark],
  ];
  return lines.filter(([, said]) => said !== "");
}

export const emptyCharge = (key: number, type: ChargeForm["type"] = "revenue"): ChargeForm => ({ key, type, code: "", what: "", amount: null, currency: "EUR" });

const NO_GOODS = { dangerous: null, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "" };
export const PACKING_GROUPS: { value: string; label: string }[] = [
  { value: "I", label: "PG I" },
  { value: "II", label: "PG II" },
  { value: "III", label: "PG III" },
  { value: "none", label: "None" },
];
/** "UN 1263 Paint · class 3 · PG II"; "" when not dangerous. */
export const goodsWords = (b: { dangerous: boolean; adrUn: string; adrClass: string; adrProperName?: string; adrPackingGroup?: string }): string =>
  b.dangerous ? [[`UN ${b.adrUn}`, b.adrProperName].filter(Boolean).join(" "), `class ${b.adrClass}`, b.adrPackingGroup && b.adrPackingGroup !== "none" && `PG ${b.adrPackingGroup}`].filter(Boolean).join(" · ") : "";
/** What the agent stated of cargo that is not dangerous, for our own people; "" where an older API does not say. */
export const statedWords = (b: { dangerous: boolean; dangerousStated?: boolean }): string => (b.dangerous || b.dangerousStated === undefined ? "" : b.dangerousStated ? "stated as not dangerous" : "not stated whether dangerous");

/** The form of a new booking, or of one to change: one from before it was asked says nothing of dangerous goods. */
export function bookingForm(b: AgentBooking | null): BookingForm {
  if (!b) return { kind: "nominated", shipmentId: null, shipper: "", consignee: "", reference: "", cargoDescription: "", colli: null, weightKg: null, volumeCbm: null, ...NO_GOODS, ...NOTHING_MORE, charges: [emptyCharge(0)] };
  const { kind, shipper, consignee, reference, cargoDescription, colli, weightKg, volumeCbm, dangerous, dangerousStated, adrUn, adrClass, adrProperName = "", adrPackingGroup = "", charges, more } = b;
  return { kind, shipmentId: null, shipper, consignee, reference, cargoDescription, colli, weightKg, volumeCbm, dangerous: dangerous || dangerousStated ? dangerous : null, adrUn, adrClass, adrProperName, adrPackingGroup, ...NOTHING_MORE, ...(more ? { ...more, packages: more.packages.map((p, key) => ({ ...p, key })) } : {}), charges: chargeForms(charges) };
}

/** The form with one of the shipments picked: its parties and the cargo it has; an unknown figure stays empty, and so do the dangerous goods' details, which were those of the cargo before; one not marked as dangerous is still to be said so. null: cargo typed by hand again. */
export function withShipment(form: BookingForm, s: interfaces.AgentShipmentToBook | null): BookingForm {
  if (!s) return { ...form, shipmentId: null, shipper: "", consignee: "", cargoDescription: "", colli: null, weightKg: null, volumeCbm: null, packages: [], ...NO_GOODS };
  return { ...form, shipmentId: s.id, shipper: s.shipper, consignee: s.consignee, cargoDescription: s.cargoDescription, colli: s.colli || null, weightKg: s.weightKg || null, volumeCbm: s.volumeCbm || null, packages: [], ...NO_GOODS, dangerous: s.dangerous || null };
}

/** The amounts of a booking as its form holds them. */
export const chargeForms = (charges: readonly interfaces.AgentCharge[]): ChargeForm[] => charges.map(({ type, code = "", what, amount, currency }, key) => ({ key, type, code, what: chargeNote(code, what), ...(code ? {} : { worded: true }), amount, currency }));

/** A row of the money nothing was typed in: left out of what is sent. */
const untouched = (c: ChargeForm) => !c.code && !c.what.trim() && c.amount === null;

/** A dangerous goods class as the server takes it (api lib/coLoadingBooking checkBooking): "3", "6.1", "1.4G". */
const ADR_CLASS = /^[1-9](\.[1-9][A-Z]?)?$/i;

/** What is wrong with the figures, the packages or the amounts, or null. */
export function cargoProblem(f: BookingForm): string | null {
  return figuresProblem(f) ?? chargesProblem(f);
}
function figuresProblem(f: BookingForm): string | null {
  if (f.packages.some((p) => p.pieces === null || !Number.isInteger(p.pieces) || p.pieces < 1)) return "Packages: give the pieces of each line, 1 or more.";
  if (f.packages.some((p) => !sized(p) && [p.lengthCm, p.widthCm, p.heightCm].some((v) => v !== null))) return "Packages: give the length, the width and the height of a line, or none of them.";
  if (f.packages.some((p) => [p.lengthCm, p.widthCm, p.heightCm].some((v) => v !== null && !(v > 0)))) return "Packages: give each size in cm, above 0.";
  if (f.colli === null || !Number.isInteger(f.colli) || f.colli < 1) return "Give the number of colli, 1 or more.";
  if (!(f.weightKg !== null && f.weightKg > 0)) return "Give the weight in kg, above 0.";
  return f.volumeCbm !== null && f.volumeCbm > 0 ? null : "Give the volume in cbm, above 0.";
}
function chargesProblem(f: BookingForm): string | null {
  if (f.kind !== "routed") return null;
  const typed = f.charges.filter((c) => !untouched(c));
  if (typed.length === 0) return "A routed shipment needs its revenue, its collectables or both.";
  for (const c of typed) {
    const wrong = pickedProblem({ code: c.worded && !c.code && c.what.trim() ? "other" : c.code, note: c.what, amount: c.amount });
    if (wrong) return `${CHARGE_LABEL[c.type]}: ${wrong.charAt(0).toLowerCase()}${wrong.slice(1)}`;
  }
  return null;
}

/** Why the form is not sent yet, or null. `named`: its cargo is one of our shipments, whose parties are not typed. */
export function bookingProblem(f: BookingForm, named: boolean): string | null {
  if (!named && !f.shipper.trim()) return "Give the shipper.";
  if (!named && !f.consignee.trim()) return "Give the consignee.";
  const figures = figuresProblem(f);
  if (figures) return figures;
  if (f.dangerous === null) return "Say whether the goods are dangerous.";
  if (f.dangerous && !/^(un\s*)?\d{4}$/i.test(f.adrUn.trim())) return "Dangerous goods: give the UN number, 4 digits (e.g. 1203).";
  if (f.dangerous && !ADR_CLASS.test(f.adrClass.trim())) return "Dangerous goods: give the class (e.g. 3 or 6.1).";
  if (f.dangerous && !f.adrProperName.trim()) return "Dangerous goods: give the proper shipping name (e.g. Paint).";
  if (f.dangerous && !f.adrPackingGroup) return 'Dangerous goods: pick the packing group, or "None" where the goods have none.';
  return chargesProblem(f);
}

/** What is sent for a form without a problem. */
export function bookingRequest(f: BookingForm): interfaces.AgentBookingInput {
  return {
    shipper: f.shipper,
    consignee: f.consignee,
    reference: f.reference,
    cargoDescription: f.cargoDescription,
    colli: f.colli ?? 0,
    weightKg: f.weightKg ?? 0,
    volumeCbm: f.volumeCbm ?? 0,
    dangerous: f.dangerous === true,
    adrUn: f.dangerous ? f.adrUn : "",
    adrClass: f.dangerous ? f.adrClass : "",
    adrProperName: f.dangerous ? f.adrProperName : "",
    adrPackingGroup: f.dangerous ? f.adrPackingGroup : "",
    charges: f.kind === "routed" ? f.charges.filter((c) => !untouched(c)).map(({ type, code, what, amount, currency }) => ({ type, what: chargeText(code, what), ...(code ? { code } : {}), amount: amount ?? 0, currency })) : [],
    more: {
      packages: f.packages.map(({ key: _row, pieces, ...p }) => ({ ...p, pieces: pieces ?? 0 })),
      incoterm: f.incoterm,
      readyOn: f.readyOn || null,
      shipperContact: f.shipperContact,
      notifyParty: f.notifyParty,
      orderNumbers: f.orderNumbers,
      remark: f.remark,
    },
  };
}

/** The warning that a booking takes the box over its limit, or null. `was`: what the booking takes already, when it is changed. Never a refusal. */
export function bookingOverWords(box: { volume: BoxMeter | null; weight: BoxMeter | null }, f: Pick<BookingForm, "weightKg" | "volumeCbm">, was: { weightKg: number; volumeCbm: number } | null): string | null {
  const over = (kind: MeterKind, meter: BoxMeter | null, more: number) => {
    if (!meter) return "";
    const used = usedWith(kind, meter, more);
    return used > meter.limit && more > 0 ? `${kind} to ${wholePct((used / meter.limit) * 100)}%` : "";
  };
  const overs = [over("volume", box.volume, (f.volumeCbm ?? 0) - (was?.volumeCbm ?? 0)), over("weight", box.weight, (f.weightKg ?? 0) - (was?.weightKg ?? 0))].filter(Boolean);
  return overs.length > 0 ? `This would bring the box's ${overs.join(" and its ")}, over its limit. You can still send it.` : null;
}

/** An amount of a booking in words: "Revenue · Ocean freight: 1,250.00 EUR". */
export const chargeWords = (c: interfaces.AgentCharge): string => `${CHARGE_LABEL[c.type]} · ${c.what}: ${fmtMoney(c.amount, c.currency, true)}`;

// ─── Our people's answer ───

type ToDecide = interfaces.AgentBookingToDecide;

/** Our shipment a booking names, by its number. */
const jobOf = (b: ToDecide): string => b.jobNumber || "The shipment";

/** What accepting does with the dangerous goods the agent declared on one of our shipments. */
const GOODS_WORDS: Record<ToDecide["declaredGoods"], (b: ToDecide) => string[]> = {
  none: () => [],
  write: (b) => [`The UN number, class and packing group the agent declared (${b.adr}) are written on ${jobOf(b)}.`],
  mark: (b) => [`${jobOf(b)} is marked as dangerous goods. It has several cargo lines: put ${b.adr} on the right one yourself.`],
  differs: () => [],
};

/** What accepting the booking does, line by line, before it is done. */
export function acceptWords(b: ToDecide): string[] {
  const agent = b.agentName || "the agent's company";
  if (b.shipment) return [b.inBox ? `${jobOf(b)} is in the box already: the agent sees its booking as accepted, and nothing else in the box changes.` : `${jobOf(b)} goes in the box, with its own figures.`, ...GOODS_WORDS[b.declaredGoods](b)];
  return [
    "A new shipment is created with this cargo and goes in the box.",
    b.kind === "routed" ? `Customer and Agent: ${agent}. You can change the customer on the shipment.` : `Agent: ${agent}. The customer stays empty: fill it in on the shipment.`,
    ...(b.charges.some((c) => c.type === "revenue") ? ["Revenue becomes selling lines on its Costs Breakdown, ticked for the invoice."] : []),
    ...(b.charges.some((c) => c.type === "collectable")
      ? ["Collectables become selling lines of their own: they are invoiced to the consignee separately, and the same amount is owed to the agent. It is the agent's money, so it is not in our revenue or profit."]
      : []),
  ];
}

/** What refusing the booking does to the box. */
export const refuseWords = (b: ToDecide): string =>
  b.inBox ? `${jobOf(b)} stays in the box, where one of us put it: only the booking is refused.` : `Its cargo leaves the box's figures at once.${b.shipment ? ` ${jobOf(b)} itself stays as it is.` : ""}`;

/** Where a shipment's own figures are not what the agent booked: they are what counts once it is accepted. null when they agree. */
export function figuresDiffer(b: ToDecide): string | null {
  const own = b.shipment;
  if (!own) return null;
  const n = (v: number, unit: string) => `${v.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${unit}`;
  const off = (x: number, y: number) => Math.abs(x - y) > 0.0005;
  const parts = [
    off(own.colli, b.colli) ? `${n(own.colli, "colli")}, not ${n(b.colli, "colli")}` : "",
    off(own.weightKg, b.weightKg) ? `${n(own.weightKg, "kg")}, not ${n(b.weightKg, "kg")}` : "",
    off(own.volumeCbm, b.volumeCbm) ? `${n(own.volumeCbm, "cbm")}, not ${n(b.volumeCbm, "cbm")}` : "",
  ].filter(Boolean);
  return parts.length > 0 ? `The shipment says ${parts.join("; ")} as the agent booked. The box counts the shipment's figures once it is accepted.` : null;
}

/** Where our shipment names other dangerous goods than the agent declared: nothing is written over them. null when there is nothing to check. */
export const goodsDiffer = (b: ToDecide): string | null =>
  b.declaredGoods === "differs" ? `${jobOf(b)} names ${b.ownAdr.join(", ")}, the agent declared ${b.adr}. The shipment keeps its own: check with the agent which is right.` : null;

/** Where an accepted booking's shipment stands now, when that is not simply in the box; "" otherwise. */
export const acceptedNote = (b: Pick<interfaces.AgentAnsweredBooking, "shipmentIs">): string =>
  b.shipmentIs === "cancelled" ? "The shipment was cancelled since." : b.shipmentIs === "off_sailing" ? "The shipment is no longer on this sailing." : "";

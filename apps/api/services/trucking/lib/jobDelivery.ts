import { businessDay } from "../../../lib/businessDate";

// The job's delivery date as Trucking writes it (Owl Council 3, F6 · S7): only once every live (not cancelled)
// consignment of the job is delivered, and then the last delivery's day - the customer invoice's tax date follows
// it, so a job with two drops is not dated by the first. A job whose deliveries fall in two months is told so.
// Pure.

export interface JobDelivery {
  /** The last delivery's Prague day once every live consignment is delivered; null while one is not */
  date: string | null;
  /** The months its deliveries fall in ("2026-10", "2026-11"), oldest first */
  months: string[];
}

export function jobDelivery(consignments: readonly { deliveredAt: Date | null; cancelledAt: Date | null }[]): JobDelivery {
  const live = consignments.filter((c) => !c.cancelledAt);
  const days = live.flatMap((c) => (c.deliveredAt ? [businessDay(c.deliveredAt)] : [])).sort();
  const months = [...new Set(days.map((d) => d.slice(0, 7)))];
  if (!live.length || days.length !== live.length) return { date: null, months };
  return { date: days.at(-1)!, months };
}

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (ym: string) => `${MONTH[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Needs attention on a job delivered across month-end: the invoice's tax date is the last delivery's. */
export function acrossMonthsText(jobNumber: string, months: readonly string[]): string {
  return `Job ${jobNumber} was delivered in ${months.map(monthName).join(" and ")}: its delivery date - and the invoice's tax date - is the last delivery's; invoice each month's deliveries apart if the customer or the books need it`;
}

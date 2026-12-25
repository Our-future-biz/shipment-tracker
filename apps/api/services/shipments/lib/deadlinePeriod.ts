import { isRealYmd } from "../../../lib/businessDate";
import type { DeadlinePeriod } from "../interfaces/interfaces";

export const DEADLINE_PERIODS: DeadlinePeriod[] = ["OVERDUE", "TODAY", "THIS_WEEK", "NEXT_WEEK", "LATER"];

/**
 * Which part of the dashboard a day falls in, seen from `today` (both Prague days, YYYY-MM-DD):
 * overdue, today, the rest of this week (weeks end on Sunday), next week, or later; null when the
 * value isn't a day.
 */
export function deadlinePeriod(date: string, today: string): DeadlinePeriod | null {
  if (!isRealYmd(date)) return null;
  // Calendar days are counted in UTC, where no day is 23 or 25 hours long.
  const todayStart = new Date(`${today}T00:00:00Z`);
  const diffDays = Math.round((Date.parse(`${date}T00:00:00Z`) - todayStart.getTime()) / 86_400_000);

  if (diffDays < 0) return "OVERDUE";
  if (diffDays === 0) return "TODAY";
  const daysToEndOfWeek = 7 - (todayStart.getUTCDay() || 7); // Monday=1..Sunday=7
  if (diffDays <= daysToEndOfWeek) return "THIS_WEEK";
  if (diffDays <= daysToEndOfWeek + 7) return "NEXT_WEEK";
  return "LATER";
}

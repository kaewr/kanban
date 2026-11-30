import { TIME_ZONE } from "./constants";
import type { YearType } from "@/types/domain";

const BE_OFFSET = 543;
export const MIN_YEAR = 2543;
export const MAX_YEAR = 2643;

export type YearSettings = { yearType: YearType; fiscalStartMonth: number };

/**
 * BR-09 / BR-10: the current board year in the Buddhist Era.
 * calendar: Jan–Dec. fiscal: named by the year it ends in
 * (start month Oct -> Oct 2569 is fiscal 2570).
 */
export function currentBoardYear(settings: YearSettings, now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "numeric",
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === "year")?.value) + BE_OFFSET;
  const month = Number(parts.find((p) => p.type === "month")?.value);

  if (settings.yearType === "fiscal" && settings.fiscalStartMonth > 1 && month >= settings.fiscalStartMonth) {
    return year + 1;
  }
  return year;
}

/** The board year a Bangkok date (YYYY-MM-DD) belongs to (FR-33 links to a day on a board). */
export function boardYearOfDay(day: string, settings: YearSettings): number {
  return currentBoardYear(settings, new Date(`${day}T12:00:00+07:00`));
}

export function yearLabel(year: number, yearType: YearType): string {
  return yearType === "fiscal" ? `ปีงบประมาณ ${year}` : `พ.ศ. ${year}`;
}

/** FR-12 options: current year ±1 plus every year that has tasks, newest first. */
export function yearOptions(current: number, taskYears: readonly number[]): number[] {
  const set = new Set<number>([current - 1, current, current + 1, ...taskYears]);
  return [...set].filter((y) => y >= MIN_YEAR && y <= MAX_YEAR).sort((a, b) => b - a);
}

export function parseYearParam(raw: unknown, fallback: number): number {
  const value = typeof raw === "string" ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR ? value : fallback;
}

export const THAI_MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
] as const;

/** e.g. fiscal 2570 starting in October -> "ตุลาคม 2569 – กันยายน 2570". */
export function fiscalRangeLabel(fiscalYear: number, startMonth: number): string {
  if (startMonth <= 1) return `มกราคม – ธันวาคม ${fiscalYear}`;
  return `${THAI_MONTHS[startMonth - 1]} ${fiscalYear - 1} – ${THAI_MONTHS[startMonth - 2]} ${fiscalYear}`;
}

/** First and last Gregorian date (YYYY-MM-DD) of a board year (BR-10). */
export function yearDateRange(year: number, yearType: YearType, fiscalStartMonth: number): { from: string; to: string } {
  const gregorian = year - BE_OFFSET;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (yearType !== "fiscal" || fiscalStartMonth <= 1) return { from: `${gregorian}-01-01`, to: `${gregorian}-12-31` };
  const lastMonth = fiscalStartMonth - 1;
  const lastDay = new Date(Date.UTC(gregorian, lastMonth, 0)).getUTCDate();
  return { from: `${gregorian - 1}-${pad(fiscalStartMonth)}-01`, to: `${gregorian}-${pad(lastMonth)}-${pad(lastDay)}` };
}

// FR-36: the "เสร็จแล้ว" column shows the last RECENT_DONE_DAYS days; older done tasks live in
// the archive page ("คลังงานเสร็จ"). Nothing is stored: it only depends on completed_at.
import { bangkokDate, daysBetween } from "./dates";
import type { BoardTask } from "./types";

/** Days of finished work kept on the board, today included. */
export const RECENT_DONE_DAYS = 7;

/** YYYY-MM-DD shifted by whole days. */
function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** First Bangkok day still shown on the board, e.g. today 2026-12-02 -> 2026-11-26. */
export function firstRecentDay(today: string): string {
  return shiftDate(today, -(RECENT_DONE_DAYS - 1));
}

/** A done task finished before the recent window (or with no finish time) belongs to the archive. */
export function isArchivedDone(task: Pick<BoardTask, "status" | "completedAt">, today: string): boolean {
  if (task.status !== "done") return false;
  if (!task.completedAt) return true;
  return daysBetween(bangkokDate(task.completedAt), today) >= RECENT_DONE_DAYS;
}

/**
 * BR-74: archived work is locked for everyone but admins: its column, dates and year stay as they
 * are (save_board_changes enforces the same). Unsaved new tasks are never locked.
 */
export function isArchiveLocked(
  task: Pick<BoardTask, "status" | "completedAt" | "isNew">,
  today: string,
  canEditArchive: boolean,
): boolean {
  return !canEditArchive && !task.isNew && isArchivedDone(task, today);
}

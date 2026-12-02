import { DOCUMENT_URL_MAX, SHORT_TERM_MAX_DAYS, STATUSES_REQUIRING_START, TITLE_MAX, WIP_LIMIT } from "./constants";
import { bangkokDate, daysBetween } from "./dates";
import { MAX_YEAR, MIN_YEAR } from "./year";
import type { BoardTask, TaskInput } from "./types";
import type { TaskStatus } from "@/types/domain";

/**
 * BR-03 / BR-04: date changes caused by moving a task to another column.
 * The server re-applies the same rules on save (M6).
 */
export function statusChangeDates(
  task: Pick<BoardTask, "status" | "startedAt" | "completedAt">,
  to: TaskStatus,
  now: string,
): Pick<BoardTask, "startedAt" | "completedAt"> {
  if (task.status === to) return { startedAt: task.startedAt, completedAt: task.completedAt };

  const startedAt = to === "in_progress" && !task.startedAt ? now : task.startedAt; // BR-03
  let completedAt = task.completedAt;
  if (to === "done") completedAt = now; // BR-04 into done
  else if (task.status === "done") completedAt = null; // BR-04 out of done

  return { startedAt, completedAt };
}

export type TaskInputErrors = Partial<Record<keyof TaskInput, string>>;

/** BR-57: at most a year of minutes (matches the DB check). */
export const DURATION_MAX = 525_600;

/**
 * BR-57 (changed 2 Dec 2026): a task created in "done" or moved into it since the last save
 * needs at least 1 minute before it can be saved. Mirrors the check in save_board_changes.
 * Saved done tasks without minutes (older ones, or 0 from a reviewer) are left alone.
 */
export function missingDuration(
  task: Pick<BoardTask, "isNew" | "isDeleted" | "status" | "durationMinutes" | "moves">,
): boolean {
  const entered = task.isNew || task.moves.some((m) => m.to === "done");
  return (
    !task.isDeleted &&
    task.status === "done" &&
    entered &&
    (task.durationMinutes == null || task.durationMinutes < 1) // drafts saved before BR-57 have no field at all
  );
}

/** e.g. 45 -> "45 นาที", 90 -> "1 ชม. 30 นาที", 120 -> "2 ชม.". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} นาที`;
  return m === 0 ? `${h.toLocaleString("th-TH")} ชม.` : `${h.toLocaleString("th-TH")} ชม. ${m} นาที`;
}

/** Validates the task dialog. `status` is the column the task is (or will be) in. */
export function validateTaskInput(input: TaskInput, status: TaskStatus, isNew: boolean): TaskInputErrors {
  const errors: TaskInputErrors = {};
  const title = input.title.trim();

  if (title.length === 0) errors.title = "กรุณากรอกชื่องาน";
  else if (title.length > TITLE_MAX) errors.title = `ชื่องานต้องไม่เกิน ${TITLE_MAX} ตัวอักษร`;

  if (!input.categoryId) errors.categoryId = "กรุณาเลือกหมวดหมู่";
  if (![1, 2, 3].includes(input.priority)) errors.priority = "ความสำคัญไม่ถูกต้อง";
  if (!Number.isInteger(input.year) || input.year < MIN_YEAR || input.year > MAX_YEAR) {
    errors.year = "ปีไม่ถูกต้อง";
  }
  if (input.progress !== null && (!Number.isInteger(input.progress) || input.progress < 0 || input.progress > 100)) {
    errors.progress = "ความคืบหน้าต้องเป็นจำนวนเต็ม 0–100";
  }

  // BR-01: creating in in_progress/review/done needs a start date; done also an end date.
  if (isNew && STATUSES_REQUIRING_START.includes(status) && !input.startedAt) {
    errors.startedAt = "กรุณากรอกวันเวลาเริ่มจริง";
  }
  if (isNew && status === "done" && !input.completedAt) {
    errors.completedAt = "กรุณากรอกวันเวลาเสร็จจริง";
  }
  if (input.startedAt && input.completedAt && Date.parse(input.completedAt) < Date.parse(input.startedAt)) {
    errors.completedAt = "วันเวลาเสร็จต้องไม่ก่อนวันเวลาเริ่ม";
  }

  // FR-34: optional document link, http(s) only (mirrors the DB check).
  if (!isValidDocumentUrl(input.documentUrl)) {
    errors.documentUrl = `ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https:// และยาวไม่เกิน ${DOCUMENT_URL_MAX.toLocaleString("th-TH")} ตัวอักษร`;
  }

  // BR-57: minutes worked; every task in done needs at least 1 when saved from the dialog.
  if (status === "done") {
    const m = input.durationMinutes;
    if (m === null) {
      errors.durationMinutes = "กรุณากรอกเวลาที่ใช้ (นาที)";
    } else if (!Number.isInteger(m) || m < 1 || m > DURATION_MAX) {
      errors.durationMinutes = `เวลาที่ใช้ต้องเป็นจำนวนเต็ม 1–${DURATION_MAX.toLocaleString("th-TH")} นาที`;
    }
  }

  return errors;
}

/** FR-34: "" (none) or an http(s) link without spaces, at most DOCUMENT_URL_MAX characters. */
export function isValidDocumentUrl(value: string): boolean {
  const url = value.trim();
  if (url === "") return true;
  return url.length <= DOCUMENT_URL_MAX && /^https?:\/\/\S+$/i.test(url);
}

/** BR-07: short_term task due more than a week (SHORT_TERM_MAX_DAYS) after creation -> suggest long_term. */
export function suggestsLongTerm(task: Pick<BoardTask, "status" | "dueDate" | "createdAt">): boolean {
  if (task.status !== "short_term" || !task.dueDate) return false;
  return daysBetween(bangkokDate(task.createdAt), task.dueDate) > SHORT_TERM_MAX_DAYS;
}

/** BR-08: WIP warning (does not block). */
export function exceedsWipLimit(inProgressCount: number): boolean {
  return inProgressCount > WIP_LIMIT;
}

/** FR-13: tasks due within this many days (today included) are highlighted orange. */
export const DUE_SOON_DAYS = 3;

export type DueState = { kind: "overdue"; days: number } | { kind: "soon"; days: number } | null;

/**
 * FR-13: overdue = due date before today (red); due today .. today + 3 days = soon (orange).
 * Finished tasks are never highlighted. `today` is a Bangkok date (YYYY-MM-DD).
 */
export function dueState(task: Pick<BoardTask, "status" | "dueDate">, today: string): DueState {
  if (task.status === "done" || !task.dueDate) return null;
  const days = daysBetween(today, task.dueDate);
  if (days < 0) return { kind: "overdue", days: -days };
  if (days <= DUE_SOON_DAYS) return { kind: "soon", days };
  return null;
}

export function dueLabel(state: NonNullable<DueState>): string {
  if (state.kind === "overdue") return `เกินกำหนด ${state.days} วัน`;
  if (state.days === 0) return "ครบกำหนดวันนี้";
  if (state.days === 1) return "ครบกำหนดพรุ่งนี้";
  return `อีก ${state.days} วันครบกำหนด`;
}

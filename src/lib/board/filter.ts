import { bangkokDate } from "./dates";
import { dueState } from "./rules";
import type { BoardTask, TaskMove } from "./types";
import type { TaskPriority } from "@/types/domain";

/** FR-14: board search and filters (client-side only, not saved). */
export type BoardFilter = {
  query: string;
  categoryId: string; // "" = all
  priority: TaskPriority | 0; // 0 = all
  due: "all" | "overdue" | "soon";
  /** FR-33: Bangkok date YYYY-MM-DD the task was created, moved, finished or changed; "" = any day. */
  day: string;
  /** BR-63: "" = any, "none" = ไม่ระบุ, otherwise a preset id. */
  presetId: string;
};

export const EMPTY_FILTER: BoardFilter = { query: "", categoryId: "", priority: 0, due: "all", day: "", presetId: "" };

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD value from a URL or input, or "" when it is not a real date. */
export function parseDayParam(raw: unknown): string {
  if (typeof raw !== "string" || !DAY_PATTERN.test(raw)) return "";
  const date = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw ? "" : raw;
}

export function isFilterActive(filter: BoardFilter): boolean {
  return (
    filter.query.trim() !== "" ||
    filter.categoryId !== "" ||
    filter.priority !== 0 ||
    filter.due !== "all" ||
    filter.day !== "" ||
    filter.presetId !== ""
  );
}

/** FR-33: did anything happen to the task on this Bangkok day? */
export function touchedOn(
  task: Pick<BoardTask, "createdAt" | "completedAt" | "updatedAt">,
  moves: readonly TaskMove[],
  day: string,
): boolean {
  const stamps = [task.createdAt, task.completedAt, task.updatedAt, ...moves.map((m) => m.movedAt)];
  return stamps.some((s) => typeof s === "string" && s !== "" && bangkokDate(s) === day);
}

export function matchesFilter(
  task: Pick<
    BoardTask,
    | "title"
    | "description"
    | "categoryId"
    | "priority"
    | "status"
    | "dueDate"
    | "createdAt"
    | "completedAt"
    | "updatedAt"
    | "titlePresetId"
  >,
  filter: BoardFilter,
  today: string,
  moves: readonly TaskMove[] = [],
): boolean {
  const query = filter.query.trim().toLocaleLowerCase("th");
  if (query) {
    const text = `${task.title}\n${task.description ?? ""}`.toLocaleLowerCase("th");
    if (!text.includes(query)) return false;
  }
  if (filter.categoryId && task.categoryId !== filter.categoryId) return false;
  if (filter.priority && task.priority !== filter.priority) return false;
  if (filter.due !== "all" && dueState(task, today)?.kind !== filter.due) return false;
  if (filter.day && !touchedOn(task, moves, filter.day)) return false;
  if (filter.presetId === "none" && task.titlePresetId) return false;
  if (filter.presetId && filter.presetId !== "none" && task.titlePresetId !== filter.presetId) return false;
  return true;
}

/** Each column shows this many cards at first, then this many more per click. */
export const COLUMN_PAGE_SIZE = 10;

/**
 * The cards a column shows: the first `limit` (by position, or for "เสร็จแล้ว" the most
 * recently finished), plus any card the user has touched and not saved yet, so a moved
 * card never disappears into the hidden part. Column order is kept.
 */
export function pageColumn<T extends Pick<BoardTask, "id" | "completedAt">>(
  tasks: T[],
  limit: number,
  pick: "position" | "latestDone",
  alwaysShow: (task: T) => boolean,
): T[] {
  if (tasks.length <= limit) return tasks;
  const ordered =
    pick === "latestDone"
      ? [...tasks].sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""))
      : tasks;
  const chosen = new Set(ordered.slice(0, limit).map((t) => t.id));
  return tasks.filter((t) => chosen.has(t.id) || alwaysShow(t));
}

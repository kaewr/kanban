// FR-35: per-column order on the board. "position" is the order the person dragged; the
// other two order by when the card arrived in its column (moved in, or created there).
import { arrivedAt } from "./history";
import type { BoardTask, TaskMove } from "./types";
import type { TaskStatus } from "@/types/domain";

export const COLUMN_SORTS = ["position", "newest", "oldest"] as const;
export type ColumnSort = (typeof COLUMN_SORTS)[number];
export type ColumnSorts = Partial<Record<TaskStatus, ColumnSort>>;

export const COLUMN_SORT_LABEL: Record<ColumnSort, string> = {
  position: "ลำดับที่จัดเอง",
  newest: "ย้ายมา/สร้างล่าสุดก่อน",
  oldest: "ย้ายมา/สร้างเก่าสุดก่อน",
};

/** When the card arrived in its current column: the last move into it, else when it was created. */
export function arrivalTime(task: Pick<BoardTask, "status" | "moves" | "createdAt">, saved: readonly TaskMove[] | undefined): string {
  return arrivedAt(task, saved) ?? task.createdAt;
}

/** Cards of one column (already in position order) in the chosen order. Ties keep position order. */
export function sortColumn<T extends Pick<BoardTask, "status" | "moves" | "createdAt">>(
  tasks: readonly T[],
  sort: ColumnSort,
  savedMoves: (task: T) => readonly TaskMove[] | undefined,
): T[] {
  if (sort === "position") return [...tasks];
  const at = new Map(tasks.map((t) => [t, Date.parse(arrivalTime(t, savedMoves(t)))]));
  const sign = sort === "newest" ? -1 : 1;
  return [...tasks].sort((a, b) => sign * ((at.get(a) ?? 0) - (at.get(b) ?? 0)));
}

/** Reads the remembered choices (localStorage JSON); anything unknown is dropped. */
export function parseColumnSorts(raw: string | null): ColumnSorts {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const result: ColumnSorts = {};
    for (const [status, sort] of Object.entries(value)) {
      if ((COLUMN_SORTS as readonly unknown[]).includes(sort) && sort !== "position") {
        result[status as TaskStatus] = sort as ColumnSort;
      }
    }
    return result;
  } catch {
    return {};
  }
}

"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { parseColumnSorts, type ColumnSort, type ColumnSorts } from "@/lib/board/sort";
import type { TaskStatus } from "@/types/domain";

// FR-35: per-browser order of each column. Not saved to the database.
const KEY = "kanban:column-sort";
const EVENT = "kanban:column-sort";

function read(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** [sorts, setSort]. The server and first paint use the dragged order. */
export function useColumnSort(): [ColumnSorts, (status: TaskStatus, sort: ColumnSort) => void] {
  const raw = useSyncExternalStore(subscribe, read, () => null);
  const sorts = useMemo(() => parseColumnSorts(raw), [raw]);
  const setSort = useCallback((status: TaskStatus, sort: ColumnSort) => {
    const next = { ...parseColumnSorts(read()), [status]: sort };
    if (sort === "position") delete next[status];
    try {
      if (Object.keys(next).length > 0) window.localStorage.setItem(KEY, JSON.stringify(next));
      else window.localStorage.removeItem(KEY);
    } catch {
      // Storage blocked: the choice simply is not remembered.
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [sorts, setSort];
}

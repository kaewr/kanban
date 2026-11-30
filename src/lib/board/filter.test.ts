import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, isFilterActive, matchesFilter, pageColumn, parseDayParam, touchedOn } from "./filter";
import { dueLabel, dueState } from "./rules";

const today = "2026-11-22";
const task = {
  title: "ปรับปรุงหน้าเว็บคณะ",
  description: "แก้ไขเมนูภาษาอังกฤษ",
  categoryId: "cat-a",
  priority: 1 as const,
  status: "in_progress" as const,
  dueDate: "2026-11-20",
  createdAt: "2026-11-18T02:00:00Z",
  completedAt: null,
  updatedAt: "2026-11-19T03:00:00Z",
};

describe("day filter (FR-33)", () => {
  it("parses only real YYYY-MM-DD dates", () => {
    expect(parseDayParam("2026-11-30")).toBe("2026-11-30");
    expect(parseDayParam("2026-02-30")).toBe("");
    expect(parseDayParam("30/11/2026")).toBe("");
    expect(parseDayParam(undefined)).toBe("");
  });

  it("matches the Bangkok day a task was created, changed, finished or moved", () => {
    const day = (d: string) => ({ ...EMPTY_FILTER, day: d });
    expect(matchesFilter(task, day("2026-11-18"), today)).toBe(true); // created
    expect(matchesFilter(task, day("2026-11-19"), today)).toBe(true); // last change
    expect(matchesFilter(task, day("2026-11-21"), today)).toBe(false);
    const moves = [{ from: "short_term" as const, to: "in_progress" as const, movedAt: "2026-11-20T18:30:00Z" }];
    // 18:30 UTC = 01:30 the next day in Bangkok.
    expect(matchesFilter(task, day("2026-11-21"), today, moves)).toBe(true);
    expect(matchesFilter(task, day("2026-11-20"), today, moves)).toBe(false);
    expect(touchedOn({ ...task, completedAt: "2026-11-22T09:00:00Z" }, [], "2026-11-22")).toBe(true);
    expect(isFilterActive(day("2026-11-22"))).toBe(true);
  });
});

describe("dueState (FR-13)", () => {
  it("is overdue before today, soon from today to +3 days, nothing after or when done", () => {
    expect(dueState({ status: "in_progress", dueDate: "2026-11-20" }, today)).toEqual({ kind: "overdue", days: 2 });
    expect(dueState({ status: "short_term", dueDate: "2026-11-22" }, today)).toEqual({ kind: "soon", days: 0 });
    expect(dueState({ status: "short_term", dueDate: "2026-11-25" }, today)).toEqual({ kind: "soon", days: 3 });
    expect(dueState({ status: "short_term", dueDate: "2026-11-26" }, today)).toBeNull();
    expect(dueState({ status: "done", dueDate: "2026-11-01" }, today)).toBeNull();
    expect(dueState({ status: "review", dueDate: null }, today)).toBeNull();
  });

  it("labels", () => {
    expect(dueLabel({ kind: "overdue", days: 2 })).toBe("เกินกำหนด 2 วัน");
    expect(dueLabel({ kind: "soon", days: 0 })).toBe("ครบกำหนดวันนี้");
    expect(dueLabel({ kind: "soon", days: 1 })).toBe("ครบกำหนดพรุ่งนี้");
    expect(dueLabel({ kind: "soon", days: 3 })).toBe("อีก 3 วันครบกำหนด");
  });
});

describe("matchesFilter (FR-14)", () => {
  it("empty filter matches everything", () => {
    expect(isFilterActive(EMPTY_FILTER)).toBe(false);
    expect(matchesFilter(task, EMPTY_FILTER, today)).toBe(true);
  });

  it("searches title and description, case-insensitive", () => {
    expect(matchesFilter(task, { ...EMPTY_FILTER, query: "เว็บ" }, today)).toBe(true);
    expect(matchesFilter(task, { ...EMPTY_FILTER, query: "อังกฤษ" }, today)).toBe(true);
    expect(matchesFilter({ ...task, title: "Website" }, { ...EMPTY_FILTER, query: "WEB" }, today)).toBe(true);
    expect(matchesFilter(task, { ...EMPTY_FILTER, query: "ประชุม" }, today)).toBe(false);
  });

  it("filters by category, priority and due state together", () => {
    expect(matchesFilter(task, { ...EMPTY_FILTER, categoryId: "cat-b" }, today)).toBe(false);
    expect(matchesFilter(task, { ...EMPTY_FILTER, priority: 2 }, today)).toBe(false);
    expect(matchesFilter(task, { ...EMPTY_FILTER, due: "overdue" }, today)).toBe(true);
    expect(matchesFilter(task, { ...EMPTY_FILTER, due: "soon" }, today)).toBe(false);
    expect(isFilterActive({ ...EMPTY_FILTER, due: "soon" })).toBe(true);
  });
});

describe("pageColumn", () => {
  const tasks = Array.from({ length: 5 }, (_, i) => ({
    id: `t${i}`,
    completedAt: `2026-11-0${5 - i}T00:00:00Z`, // t0 finished last
  }));

  it("takes the first cards by position", () => {
    expect(pageColumn(tasks, 2, "position", () => false).map((t) => t.id)).toEqual(["t0", "t1"]);
  });

  it("takes the most recently finished for the done column, in column order", () => {
    const reversed = [...tasks].reverse(); // column order t4..t0
    expect(pageColumn(reversed, 2, "latestDone", () => false).map((t) => t.id)).toEqual(["t1", "t0"]);
  });

  it("always shows touched cards and returns everything when under the limit", () => {
    expect(pageColumn(tasks, 2, "position", (t) => t.id === "t4").map((t) => t.id)).toEqual(["t0", "t1", "t4"]);
    expect(pageColumn(tasks, 10, "position", () => false)).toHaveLength(5);
  });
});

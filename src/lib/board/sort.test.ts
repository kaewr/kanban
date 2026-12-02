import { describe, expect, it } from "vitest";
import { arrivalTime, parseColumnSorts, sortColumn } from "./sort";
import type { TaskMove } from "./types";

type T = { id: string; status: "in_progress"; moves: TaskMove[]; createdAt: string };
const t = (id: string, createdAt: string, moves: TaskMove[] = []): T => ({ id, status: "in_progress", moves, createdAt });

describe("arrivalTime (FR-35)", () => {
  it("uses the last move into the column, else the creation time", () => {
    const moved = t("a", "2026-11-01T00:00:00Z", [{ from: "short_term", to: "in_progress", movedAt: "2026-11-20T00:00:00Z" }]);
    expect(arrivalTime(moved, undefined)).toBe("2026-11-20T00:00:00Z");
    expect(arrivalTime(t("b", "2026-11-05T00:00:00Z"), undefined)).toBe("2026-11-05T00:00:00Z");
    const saved: TaskMove[] = [{ from: "short_term", to: "in_progress", movedAt: "2026-11-10T00:00:00Z" }];
    expect(arrivalTime(t("c", "2026-11-01T00:00:00Z"), saved)).toBe("2026-11-10T00:00:00Z");
  });
});

describe("sortColumn (FR-35)", () => {
  const list = [
    t("old", "2026-11-01T00:00:00Z"),
    t("moved", "2026-10-01T00:00:00Z", [{ from: "review", to: "in_progress", movedAt: "2026-11-25T00:00:00Z" }]),
    t("mid", "2026-11-10T00:00:00Z"),
  ];
  const none = () => undefined;

  it("keeps position order by default", () => {
    expect(sortColumn(list, "position", none).map((x) => x.id)).toEqual(["old", "moved", "mid"]);
  });

  it("orders newest or oldest arrival first", () => {
    expect(sortColumn(list, "newest", none).map((x) => x.id)).toEqual(["moved", "mid", "old"]);
    expect(sortColumn(list, "oldest", none).map((x) => x.id)).toEqual(["old", "mid", "moved"]);
  });
});

describe("parseColumnSorts", () => {
  it("keeps known non-default choices only", () => {
    expect(parseColumnSorts('{"done":"newest","review":"oldest","short_term":"position","x":"bad"}')).toEqual({
      done: "newest",
      review: "oldest",
    });
    expect(parseColumnSorts("not json")).toEqual({});
    expect(parseColumnSorts(null)).toEqual({});
  });
});

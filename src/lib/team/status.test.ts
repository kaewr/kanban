import { describe, expect, it } from "vitest";
import { parseTeamDay, shiftDay, summarizeTeam } from "./status";

describe("team day status (FR-33)", () => {
  it("parses the function result and falls back safely", () => {
    const day = parseTeamDay({
      date: "2026-11-30",
      workday: true,
      holiday: null,
      stale_days: { in_progress: 3, review: 2 },
      people: [
        {
          id: "p1",
          username: "academic02",
          display_name: "นภัทร",
          unit_id: "academic",
          unit_name: "งานวิชาการ",
          status: "missing",
          leave_type: null,
          last_at: null,
          created: 0,
          moved: "2",
          completed: 1,
          edits: 4,
          missing_streak: 3,
          strip: [{ day: "2026-11-27", status: "done" }, { day: "2026-11-30", status: "weird" }],
          stale: [{ id: "t1", title: "งานค้าง", status: "review", idle_days: 2 }],
        },
      ],
    });
    expect(day.workday).toBe(true);
    expect(day.people[0]).toMatchObject({
      displayName: "นภัทร",
      status: "missing",
      moved: 2,
      missingStreak: 3,
      yearType: "fiscal", // missing -> default
    });
    expect(day.people[0]!.strip.map((s) => s.status)).toEqual(["done", "missing"]);
    expect(day.people[0]!.stale[0]).toEqual({ id: "t1", title: "งานค้าง", status: "review", idleDays: 2 });
    expect(parseTeamDay(null)).toMatchObject({ people: [], staleDays: { inProgress: 3, review: 2 } });
  });

  it("summarizes and shifts days", () => {
    expect(summarizeTeam([{ status: "done" }, { status: "missing" }, { status: "missing" }, { status: "leave" }])).toEqual({
      done: 1,
      missing: 2,
      leave: 1,
      off: 0,
    });
    expect(shiftDay("2026-11-30", 1)).toBe("2026-12-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });
});

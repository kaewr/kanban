import { describe, expect, it } from "vitest";
import { monthSeries, parseSummary, presetLabels, type PresetRow } from "./summary";

describe("monthSeries", () => {
  it("fiscal 2570 from October runs Oct 2569 .. Sep 2570", () => {
    const series = monthSeries(2570, "fiscal", 10, [{ month: "2026-11", done: 3 }]);
    expect(series).toHaveLength(12);
    expect(series[0]).toEqual({ key: "2026-10", label: "ต.ค. 69", done: 0 });
    expect(series[1]).toMatchObject({ key: "2026-11", done: 3 });
    expect(series[11]).toMatchObject({ key: "2027-09", label: "ก.ย. 70" });
  });

  it("calendar 2569 runs Jan .. Dec 2026", () => {
    const series = monthSeries(2569, "calendar", 10, []);
    expect(series[0].key).toBe("2026-01");
    expect(series[11].key).toBe("2026-12");
  });
});

describe("parseSummary", () => {
  it("reads the SQL result and tolerates numeric strings and nulls", () => {
    const s = parseSummary({
      today: "2026-11-22",
      totals: { open: 3, overdue: 1, done: 2, done_this_month: 1, cycle_days_avg: "2.5" },
      by_status: { long_term: 1, short_term: 1, in_progress: 1, review: 0, done: 2 },
      monthly: [{ month: "2026-11", done: 2 }],
      categories: [{ id: "c", name: "งานประจำ", done: 2 }],
      presets: [
        { id: "t", name: "งานทะเบียน", unit_id: "academic", unit_name: "งานวิชาการ", total: 3, open: 1, done: 2, overdue: 1, cycle_days_avg: "1.5", minutes_avg: 30, minutes_tasks: 1 },
        { id: null, name: null, unit_id: null, unit_name: null, total: 1, open: 1, done: 0, overdue: 0, cycle_days_avg: null, minutes_avg: null, minutes_tasks: 0 },
      ],
      review: { entered: 1, reworks: 1, rework_rate: 1, avg_wait_days: null },
      long_term: { total: 2, done: 1, avg_progress: 40 },
      people: [{ id: "p", display_name: "ก", unit_name: null, is_active: true, long_term: 1, short_term: 0, in_progress: 1, review: 0, done: 2, overdue: 1, cycle_days_avg: null }],
    });
    expect(s.totals.cycleDaysAvg).toBe(2.5);
    expect(s.review.avgWaitDays).toBeNull();
    expect(s.people[0]).toMatchObject({ displayName: "ก", counts: { done: 2 }, overdue: 1 });
    expect(s.presets[0]).toEqual({
      id: "t", name: "งานทะเบียน", unitId: "academic", unitName: "งานวิชาการ",
      total: 3, open: 1, done: 2, overdue: 1, cycleDaysAvg: 1.5, minutesAvg: 30, minutesTasks: 1,
    });
    expect(s.presets[1]).toMatchObject({ id: null, name: null, unitId: null, minutesAvg: null });
  });

  it("treats a missing presets key as no rows (older function)", () => {
    const s = parseSummary({
      today: "2026-11-22",
      totals: {}, by_status: {}, review: {}, long_term: {},
    });
    expect(s.presets).toEqual([]);
  });

  it("rejects anything else", () => {
    expect(() => parseSummary(null)).toThrow();
  });
});

describe("presetLabels", () => {
  const row = (id: string | null, name: string | null, unitName: string | null): PresetRow => ({
    id, name, unitId: unitName, unitName, total: 1, open: 0, done: 1, overdue: 0,
    cycleDaysAvg: null, minutesAvg: null, minutesTasks: 0,
  });

  it("adds the unit only to names used by more than one preset", () => {
    expect(
      presetLabels([
        row("a", "ประชุม", "งานวิชาการ"),
        row("b", "ประชุม", null),
        row("c", "รายงาน", "งานแผนงาน"),
        row(null, null, null),
      ]),
    ).toEqual(["ประชุม (งานวิชาการ)", "ประชุม (หัวข้อกลาง)", "รายงาน", "ไม่ระบุ"]);
  });
});

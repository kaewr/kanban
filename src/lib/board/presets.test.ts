import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, matchesFilter } from "./filter";
import { filterPresetOptions, presetChoices } from "./presets";
import type { BoardPreset } from "./types";

const presets: BoardPreset[] = [
  { id: "s2", name: "บันทึกข้อความ", unitId: null, sortOrder: 2 },
  { id: "s1", name: "จัดอบรม / กิจกรรม", unitId: null, sortOrder: 1 },
  { id: "a1", name: "งานข้อสอบ", unitId: "academic", sortOrder: 1 },
  { id: "p1", name: "งานแผน", unitId: "planning", sortOrder: 1 },
];

describe("title presets (BR-63, BR-64)", () => {
  it("offers the owner's unit presets and the shared ones, in order", () => {
    const c = presetChoices(presets, "academic");
    expect(c.unit.map((p) => p.id)).toEqual(["a1"]);
    expect(c.shared.map((p) => p.id)).toEqual(["s1", "s2"]);
    expect(c.extra).toBeNull();
  });

  it("keeps a task's preset of another unit selectable", () => {
    expect(presetChoices(presets, "academic", "p1").extra?.id).toBe("p1");
    expect(presetChoices(presets, "academic", "gone").extra).toBeNull();
    expect(presetChoices(presets, null).unit).toEqual([]);
  });

  it("filter options include presets used on the board", () => {
    expect(filterPresetOptions(presets, "academic", ["p1", null]).map((p) => p.id)).toEqual(["a1", "s1", "s2", "p1"]);
  });

  it("filters tasks by preset or by none", () => {
    const task = {
      title: "รับข้อสอบ 226131",
      description: null,
      categoryId: "c",
      priority: 2 as const,
      status: "short_term" as const,
      dueDate: null,
      createdAt: "2026-11-30T02:00:00Z",
      completedAt: null,
      updatedAt: null,
      titlePresetId: "a1",
    };
    expect(matchesFilter(task, { ...EMPTY_FILTER, presetId: "a1" }, "2026-11-30")).toBe(true);
    expect(matchesFilter(task, { ...EMPTY_FILTER, presetId: "s1" }, "2026-11-30")).toBe(false);
    expect(matchesFilter(task, { ...EMPTY_FILTER, presetId: "none" }, "2026-11-30")).toBe(false);
    expect(matchesFilter({ ...task, titlePresetId: null }, { ...EMPTY_FILTER, presetId: "none" }, "2026-11-30")).toBe(true);
  });
});

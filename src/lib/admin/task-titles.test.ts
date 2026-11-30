import { describe, expect, it } from "vitest";
import {
  DUPLICATE_IN_UNIT,
  DUPLICATE_PRESET,
  DUPLICATE_SHARED,
  duplicateUnits,
  matchingPresets,
  normalizePresetName,
  validatePresetName,
} from "./task-titles";

const presets = [
  { id: "s1", name: "การประชุม", unitId: null },
  { id: "a1", name: "งานข้อสอบ", unitId: "academic" },
  { id: "p1", name: "งานข้อสอบ", unitId: "planning" },
];

describe("task title presets (BR-51, BR-63, BR-64)", () => {
  it("normalizes spaces", () => {
    expect(normalizePresetName("  จัดทำ   รายงาน ")).toBe("จัดทำ รายงาน");
    expect(normalizePresetName(undefined)).toBe("");
  });

  it("rejects empty, too long and duplicates within a scope", () => {
    expect(validatePresetName("", null, [])).toBe("กรุณากรอกหัวข้องาน");
    expect(validatePresetName("ก".repeat(101), null, [])).toContain("ไม่เกิน 100");
    expect(validatePresetName("Report", null, [{ id: "x", name: "report", unitId: null }])).toBe(DUPLICATE_PRESET);
    expect(validatePresetName("งานข้อสอบ", "academic", presets)).toBe(DUPLICATE_PRESET);
    expect(validatePresetName("งานข้อสอบ", "academic", presets, "a1")).toBeNull(); // renaming itself
  });

  it("keeps shared and unit names apart, allows the same name in two units", () => {
    expect(validatePresetName("การประชุม", "academic", presets)).toBe(DUPLICATE_SHARED);
    expect(validatePresetName("งานข้อสอบ", null, presets)).toBe(DUPLICATE_IN_UNIT);
    expect(validatePresetName("งานข้อสอบ", "digital_skills", presets)).toBeNull();
  });

  it("flags names used by other units and finds matches for the quick list", () => {
    expect(duplicateUnits(presets[1]!, presets)).toEqual(["planning"]);
    expect(duplicateUnits(presets[0]!, presets)).toEqual([]);
    expect(matchingPresets("ข้อสอบ", presets).map((p) => p.id)).toEqual(["a1", "p1"]);
    expect(matchingPresets("  ", presets)).toEqual([]);
  });
});

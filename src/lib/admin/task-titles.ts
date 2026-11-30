// BR-51 / BR-63 / BR-64 task title presets ("หัวข้องาน"): shared ones (unitId null, admins)
// and per-unit ones (that unit's head, or admins). Used by the presets page and its actions.

export const PRESET_NAME_MAX = 100;
export const DUPLICATE_PRESET = "มีหัวข้องานนี้แล้ว";
export const DUPLICATE_SHARED = "มีหัวข้อนี้เป็นหัวข้อกลางอยู่แล้ว ใช้ได้เลยโดยไม่ต้องสร้าง";
export const DUPLICATE_IN_UNIT = "ชื่อนี้มีอยู่แล้วเป็นหัวข้อของงาน";

export type TitlePreset = { id: string; name: string; unitId: string | null; sortOrder: number };

/** Trims and collapses inner whitespace. */
export function normalizePresetName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

const same = (a: string, b: string) => a.toLocaleLowerCase("th") === b.toLocaleLowerCase("th");

/**
 * Thai error message, or null when the name may be used in this scope (unitId null =
 * shared). Same name twice in a scope is refused; a unit name may not repeat a shared
 * one and a shared name may not repeat a unit one (the DB checks this too). The same
 * name in two different units is allowed.
 */
export function validatePresetName(
  name: string,
  unitId: string | null,
  presets: readonly Pick<TitlePreset, "id" | "name" | "unitId">[],
  excludeId?: string,
): string | null {
  if (name.length === 0) return "กรุณากรอกหัวข้องาน";
  if (name.length > PRESET_NAME_MAX) return `หัวข้องานยาวได้ไม่เกิน ${PRESET_NAME_MAX} ตัวอักษร`;
  const others = presets.filter((p) => p.id !== excludeId && same(p.name, name));
  if (others.some((p) => p.unitId === unitId)) return DUPLICATE_PRESET;
  if (unitId !== null && others.some((p) => p.unitId === null)) return DUPLICATE_SHARED;
  if (unitId === null && others.some((p) => p.unitId !== null)) return DUPLICATE_IN_UNIT;
  return null;
}

/** Units (other than its own) that use the same name: shown as "ซ้ำกับ…" for admins. */
export function duplicateUnits(
  preset: Pick<TitlePreset, "id" | "name" | "unitId">,
  presets: readonly Pick<TitlePreset, "id" | "name" | "unitId">[],
): string[] {
  return presets
    .filter((p) => p.id !== preset.id && p.unitId !== null && p.unitId !== preset.unitId && same(p.name, preset.name))
    .map((p) => p.unitId as string);
}

/** Existing presets whose name contains the typed text (the add form's quick list). */
export function matchingPresets<T extends Pick<TitlePreset, "name">>(text: string, presets: readonly T[], limit = 8): T[] {
  const q = normalizePresetName(text).toLocaleLowerCase("th");
  if (!q) return [];
  return presets.filter((p) => p.name.toLocaleLowerCase("th").includes(q)).slice(0, limit);
}

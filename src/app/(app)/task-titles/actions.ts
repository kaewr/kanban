"use server";

import { refresh } from "next/cache";
import {
  DUPLICATE_PRESET,
  normalizePresetName,
  validatePresetName,
  type TitlePreset,
} from "@/lib/admin/task-titles";
import { requireProfile, type CurrentProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// BR-51 / BR-63 / BR-64. Writes use the caller's own session; RLS lets admins change every
// preset and unit heads only their unit's (task_title_presets_*). The checks here give
// Thai messages first. Removing a preset turns its tasks into "ไม่ระบุ" (on delete set null).

export type PresetActionResult = { ok: true } | { ok: false; error: string };

const FAILED = "บันทึกหัวข้องานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
const NOT_FOUND = "ไม่พบหัวข้องานนี้ อาจถูกแก้ไขจากที่อื่น กรุณาโหลดหน้าใหม่";
const FORBIDDEN = "คุณแก้ไขหัวข้อนี้ไม่ได้";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function loadPresets(supabase: Supabase): Promise<TitlePreset[] | null> {
  const { data, error } = await supabase
    .from("task_title_presets")
    .select("id, name, unit_id, sort_order")
    .order("sort_order")
    .order("name");
  if (error) return null;
  return data.map((p) => ({ id: p.id, name: p.name, unitId: p.unit_id, sortOrder: p.sort_order }));
}

/** Admins edit every scope; unit heads only their own unit (not the shared list). */
function canEdit(profile: CurrentProfile, unitId: string | null): boolean {
  if (profile.role === "admin") return true;
  return profile.role === "head" && unitId !== null && unitId === profile.unitId;
}

function done(): PresetActionResult {
  refresh();
  return { ok: true };
}

function dbError(code: string | undefined): PresetActionResult {
  return { ok: false, error: code === "23505" ? DUPLICATE_PRESET : FAILED };
}

export async function createPreset(rawName: string, unitId: string | null): Promise<PresetActionResult> {
  const profile = await requireProfile();
  if (!canEdit(profile, unitId)) return { ok: false, error: FORBIDDEN };
  const supabase = await createClient();
  const presets = await loadPresets(supabase);
  if (!presets) return { ok: false, error: FAILED };

  const name = normalizePresetName(rawName);
  const invalid = validatePresetName(name, unitId, presets);
  if (invalid) return { ok: false, error: invalid };

  const inScope = presets.filter((p) => p.unitId === unitId);
  const sortOrder = Math.max(0, ...inScope.map((p) => p.sortOrder)) + 1;
  const { error } = await supabase.from("task_title_presets").insert({ name, unit_id: unitId, sort_order: sortOrder });
  if (error) return dbError(error.code);
  return done();
}

export async function renamePreset(id: string, rawName: string): Promise<PresetActionResult> {
  const profile = await requireProfile();
  const supabase = await createClient();
  const presets = await loadPresets(supabase);
  if (!presets) return { ok: false, error: FAILED };
  const preset = presets.find((p) => p.id === id);
  if (!preset) return { ok: false, error: NOT_FOUND };
  if (!canEdit(profile, preset.unitId)) return { ok: false, error: FORBIDDEN };

  const name = normalizePresetName(rawName);
  const invalid = validatePresetName(name, preset.unitId, presets, id);
  if (invalid) return { ok: false, error: invalid };

  const { error } = await supabase.from("task_title_presets").update({ name }).eq("id", id);
  if (error) return dbError(error.code);
  return done();
}

export async function deletePreset(id: string): Promise<PresetActionResult> {
  const profile = await requireProfile();
  const supabase = await createClient();
  const presets = await loadPresets(supabase);
  if (!presets) return { ok: false, error: FAILED };
  const preset = presets.find((p) => p.id === id);
  if (!preset) return { ok: false, error: NOT_FOUND };
  if (!canEdit(profile, preset.unitId)) return { ok: false, error: FORBIDDEN };

  const { data, error } = await supabase.from("task_title_presets").delete().eq("id", id).select("id");
  if (error) return { ok: false, error: FAILED };
  if (data.length !== 1) return { ok: false, error: NOT_FOUND };
  return done();
}

/** Moves one preset up (-1) or down (+1) within its own list (shared, or one unit). */
export async function movePreset(id: string, direction: -1 | 1): Promise<PresetActionResult> {
  const profile = await requireProfile();
  const supabase = await createClient();
  const presets = await loadPresets(supabase);
  if (!presets) return { ok: false, error: FAILED };
  const preset = presets.find((p) => p.id === id);
  if (!preset) return { ok: false, error: NOT_FOUND };
  if (!canEdit(profile, preset.unitId)) return { ok: false, error: FORBIDDEN };

  const scope = presets.filter((p) => p.unitId === preset.unitId);
  const from = scope.findIndex((p) => p.id === id);
  const to = from + direction;
  if (to < 0 || to >= scope.length) return { ok: false, error: NOT_FOUND };
  const ordered = [...scope];
  [ordered[from], ordered[to]] = [ordered[to]!, ordered[from]!];

  const changed = ordered
    .map((p, i) => ({ id: p.id, sortOrder: i + 1, before: p.sortOrder }))
    .filter((p) => p.sortOrder !== p.before);
  for (const p of changed) {
    const { error } = await supabase.from("task_title_presets").update({ sort_order: p.sortOrder }).eq("id", p.id);
    if (error) return { ok: false, error: FAILED };
  }
  return done();
}

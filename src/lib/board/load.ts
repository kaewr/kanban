import "server-only";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";
import { toUserRole } from "@/lib/roles";
import type { UserRole, YearType } from "@/types/domain";
import { toBoardTask } from "./mapping";
import type { BoardCategory, BoardPreset, BoardTask, TaskMove } from "./types";
import { currentBoardYear, parseYearParam, yearOptions } from "./year";

export type BoardData = {
  year: number;
  yearType: YearType;
  years: number[];
  tasks: BoardTask[];
  categories: BoardCategory[];
  /** BR-63 / BR-64: every preset (names of old tasks too); the dialog offers shared + owner's unit. */
  titlePresets: BoardPreset[];
  /** The board owner's unit, whose presets the dialog offers. */
  ownerUnit: { id: string; name: string } | null;
  /** BR-54: reviewer comments on open review requests, by task id. */
  reviewComments: Record<string, string>;
  /** BR-58: column history of the loaded tasks, oldest first. */
  history: Record<string, TaskMove[]>;
};

export type BoardOwner = {
  id: string;
  username: string;
  displayName: string;
  position?: string | null;
  unitId?: string | null;
  unitName?: string | null;
  isActive?: boolean;
  role?: UserRole;
};

/** FR-11: every account an admin can open, active first. RLS returns only the caller's row for non-admins. */
export async function loadBoardOwners(): Promise<BoardOwner[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, display_name, position, is_active, role, unit_id, units(name)")
    .order("is_active", { ascending: false })
    .order("display_name");
  if (error) throw new Error("โหลดรายชื่อผู้ใช้ไม่สำเร็จ");
  return data.map((p) => ({
    id: p.id,
    username: p.username,
    displayName: p.display_name,
    position: p.position,
    unitId: p.unit_id,
    unitName: p.units?.name ?? null,
    isActive: p.is_active,
    role: toUserRole(p.role),
  }));
}

/** Loads one owner's board for a year (FR-07, FR-12). Reads go through RLS. */
export async function loadBoard(ownerId: string, yearParam: unknown): Promise<BoardData> {
  const supabase = await createClient();

  const [settingsRes, ownerRes, categoriesRes, yearsRes, presetsRes] = await Promise.all([
    supabase.from("app_settings").select("fiscal_start_month").maybeSingle(),
    // BR-31: the board follows its owner's year type (also when an admin opens it).
    supabase.from("profiles").select("year_type, unit_id, units(name)").eq("id", ownerId).maybeSingle(),
    supabase.from("categories").select("id, name, is_active").order("sort_order").order("name"),
    // Paged (1000 rows per request): one row per task, only to list the years that have work.
    fetchAll((from, to) =>
      supabase.from("tasks").select("year").eq("owner_id", ownerId).eq("is_deleted", false).order("id").range(from, to),
    ),
    supabase.from("task_title_presets").select("id, name, unit_id, sort_order").order("sort_order").order("name"),
  ]);
  if (settingsRes.error || ownerRes.error || categoriesRes.error || yearsRes.error || presetsRes.error) {
    throw new Error("โหลดข้อมูลบอร์ดไม่สำเร็จ");
  }

  const yearType: YearType = ownerRes.data?.year_type === "calendar" ? "calendar" : "fiscal";
  const current = currentBoardYear({
    yearType,
    fiscalStartMonth: settingsRes.data?.fiscal_start_month ?? 10,
  });
  const year = parseYearParam(yearParam, current);

  const tasksRes = await fetchAll((from, to) =>
    supabase
      .from("tasks")
      .select("*")
      .eq("owner_id", ownerId)
      .eq("year", year)
      .eq("is_deleted", false)
      .order("position")
      .order("id")
      .range(from, to),
  );
  if (tasksRes.error) throw new Error("โหลดงานไม่สำเร็จ");

  // Joined on tasks so the filter stays in SQL (no long id list in the URL). Paged: a busy year has
  // several moves per task, and a cut-off list would lose the newest moves.
  const historyRes = await fetchAll((from, to) =>
    supabase
      .from("task_history")
      .select("task_id, from_status, to_status, changed_at, tasks!inner(owner_id, year, is_deleted)")
      .eq("tasks.owner_id", ownerId)
      .eq("tasks.year", year)
      .eq("tasks.is_deleted", false)
      .order("changed_at")
      .order("id")
      .range(from, to),
  );
  if (historyRes.error) throw new Error("โหลดประวัติการย้ายงานไม่สำเร็จ");
  const history: Record<string, TaskMove[]> = {};
  for (const h of historyRes.data) {
    (history[h.task_id] ??= []).push({
      from: h.from_status as TaskMove["from"],
      to: h.to_status as TaskMove["to"],
      movedAt: h.changed_at,
    });
  }

  const reviewsRes = await supabase
    .from("task_reviews")
    .select("task_id, comment")
    .eq("owner_id", ownerId)
    .eq("status", "open")
    .not("comment", "is", null);
  if (reviewsRes.error) throw new Error("โหลดข้อมูลการตรวจงานไม่สำเร็จ");

  return {
    year,
    yearType,
    years: yearOptions(current, [...yearsRes.data.map((r) => r.year), year]),
    tasks: tasksRes.data.map(toBoardTask),
    categories: categoriesRes.data.map((c) => ({ id: c.id, name: c.name, isActive: c.is_active })),
    titlePresets: presetsRes.data.map((p) => ({ id: p.id, name: p.name, unitId: p.unit_id, sortOrder: p.sort_order })),
    ownerUnit:
      ownerRes.data?.unit_id && ownerRes.data.units
        ? { id: ownerRes.data.unit_id, name: ownerRes.data.units.name }
        : null,
    reviewComments: Object.fromEntries(reviewsRes.data.map((r) => [r.task_id, r.comment ?? ""])),
    history,
  };
}

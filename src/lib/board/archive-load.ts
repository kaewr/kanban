// FR-36: finished work older than the board's recent window, for the archive page.
// Server only; reads go through RLS like the board.
import { fetchAll } from "@/lib/supabase/fetch-all";
import { createClient } from "@/lib/supabase/server";
import { archiveCutoff } from "./archive";
import { bangkokDate } from "./dates";
import type { YearType } from "@/types/domain";
import { currentBoardYear, parseYearParam, yearOptions } from "./year";

export type ArchiveTask = {
  id: string;
  title: string;
  description: string | null;
  completedAt: string | null;
  durationMinutes: number | null;
  documentUrl: string | null;
  presetName: string | null;
  categoryName: string | null;
};

export type ArchiveData = {
  year: number;
  years: number[];
  yearType: YearType;
  tasks: ArchiveTask[];
};

export async function loadArchive(ownerId: string, yearParam: unknown): Promise<ArchiveData> {
  const supabase = await createClient();
  const [settingsRes, ownerRes, yearsRes] = await Promise.all([
    supabase.from("app_settings").select("fiscal_start_month").maybeSingle(),
    // BR-31: the owner's year type, as on the board.
    supabase.from("profiles").select("year_type").eq("id", ownerId).maybeSingle(),
    fetchAll((from, to) =>
      supabase.from("tasks").select("year").eq("owner_id", ownerId).eq("is_deleted", false).order("id").range(from, to),
    ),
  ]);
  if (settingsRes.error || ownerRes.error || yearsRes.error) throw new Error("โหลดคลังงานเสร็จไม่สำเร็จ");

  const yearType: YearType = ownerRes.data?.year_type === "calendar" ? "calendar" : "fiscal";
  const current = currentBoardYear({ yearType, fiscalStartMonth: settingsRes.data?.fiscal_start_month ?? 10 });
  const year = parseYearParam(yearParam, current);
  const cutoff = archiveCutoff(bangkokDate(new Date()));

  const tasksRes = await fetchAll((from, to) =>
    supabase
      .from("tasks")
      .select(
        "id, title, description, completed_at, duration_minutes, document_url, task_title_presets(name), categories(name)",
      )
      .eq("owner_id", ownerId)
      .eq("year", year)
      .eq("status", "done")
      .eq("is_deleted", false)
      .or(`completed_at.is.null,completed_at.lt.${cutoff}`)
      .order("completed_at", { ascending: false, nullsFirst: false })
      .order("id")
      .range(from, to),
  );
  if (tasksRes.error) throw new Error("โหลดคลังงานเสร็จไม่สำเร็จ");

  return {
    year,
    years: yearOptions(current, (yearsRes.data ?? []).map((r) => r.year)),
    yearType,
    tasks: tasksRes.data.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      completedAt: t.completed_at,
      durationMinutes: t.duration_minutes,
      documentUrl: t.document_url,
      presetName: t.task_title_presets?.name ?? null,
      categoryName: t.categories?.name ?? null,
    })),
  };
}

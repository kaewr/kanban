import "server-only";
import { cache } from "react";
import { bangkokDate } from "@/lib/board/dates";
import { createClient } from "@/lib/supabase/server";
import { parseTeamDay, type TeamDay } from "./status";

/** FR-33: the team the caller may see on one day (RLS: unit head = unit, admin = everyone). */
export const loadTeamDay = cache(async (date: string, unitId: string | null): Promise<TeamDay> => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("team_day_status", { p_date: date, p_unit_id: unitId ?? undefined });
  if (error) throw new Error("โหลดสถานะทีมไม่สำเร็จ");
  return parseTeamDay(data);
});

/**
 * Menu badge: people who have not recorded anything today. Uses the light
 * team_missing_count() (runs on every page). Never breaks the header.
 */
export async function countMissingToday(): Promise<number> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("team_missing_count", { p_date: bangkokDate(new Date()) });
    return error || typeof data !== "number" ? 0 : data;
  } catch {
    return 0;
  }
}
